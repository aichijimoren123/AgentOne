import { readFileSync } from 'node:fs'
import { extname } from 'node:path'
import { PluginInstallError, type PluginInstaller } from '../agent-plugins/install.ts'
import type { LoadedPlugin } from '../agent-plugins/load.ts'
import type { HookFailureEntry } from '../agent-plugins/monitor.ts'
import type { RegistryEntry } from '../agent-plugins/registry.ts'
import { HttpError } from '../agent/agent.ts'
import { readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import type { AgentPluginDetailDTO, AgentPluginPreviewDTO, AgentPluginSummaryDTO } from '../types.ts'

function mimeForIcon(filePath: string): string {
  switch (extname(filePath).toLowerCase()) {
    case '.svg':
      return 'image/svg+xml'
    case '.png':
      return 'image/png'
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg'
    case '.webp':
      return 'image/webp'
    default:
      return 'application/octet-stream'
  }
}

function toSummaryDTO(
  name: string,
  plugin: LoadedPlugin,
  entry: Pick<RegistryEntry, 'enabled' | 'source' | 'installedAt'>,
  pendingApproval: boolean,
  failures: HookFailureEntry[],
): AgentPluginSummaryDTO {
  if (!plugin.ok) {
    return {
      name,
      displayName: null,
      version: null,
      description: null,
      enabled: entry.enabled,
      ok: false,
      pendingApproval,
      hasIcon: false,
      counts: { skills: 0, mcpServers: 0, hooks: 0 },
      diagnosticCount: plugin.diagnostics.length,
      failureCount: failures.length,
      source: entry.source ?? null,
      installedAt: entry.installedAt ?? null,
    }
  }
  return {
    name: plugin.manifest.name,
    displayName: plugin.manifest.displayName ?? null,
    version: plugin.manifest.version ?? null,
    description: plugin.manifest.description ?? null,
    enabled: entry.enabled,
    ok: true,
    pendingApproval,
    hasIcon: plugin.icon !== null,
    counts: {
      skills: plugin.skills.length,
      mcpServers: plugin.mcpServers.length,
      hooks: plugin.hooks.length,
    },
    diagnosticCount: plugin.diagnostics.length,
    failureCount: failures.length,
    source: entry.source ?? null,
    installedAt: entry.installedAt ?? null,
  }
}

function toDetailDTO(
  name: string,
  plugin: LoadedPlugin,
  entry: Pick<RegistryEntry, 'enabled' | 'disabledSkills' | 'source' | 'installedAt'>,
  pendingApproval: boolean,
  failures: HookFailureEntry[],
): AgentPluginDetailDTO {
  const summary = toSummaryDTO(name, plugin, entry, pendingApproval, failures)
  const recentFailures = failures.map((f) => ({
    at: f.at,
    event: f.event,
    command: f.command,
    reason: f.reason,
    detail: f.detail,
    ms: f.ms,
  }))
  if (!plugin.ok) {
    return {
      ...summary,
      author: null,
      homepage: null,
      repository: null,
      license: null,
      privacyPolicyUrl: null,
      termsOfServiceUrl: null,
      skills: [],
      mcpServers: [],
      hooks: [],
      diagnostics: plugin.diagnostics,
      recentFailures,
    }
  }
  const disabledSkills = new Set(entry.disabledSkills ?? [])
  return {
    ...summary,
    author: plugin.manifest.author ?? null,
    homepage: plugin.manifest.homepage ?? null,
    repository: plugin.manifest.repository ?? null,
    license: plugin.manifest.license ?? null,
    privacyPolicyUrl: plugin.manifest.privacyPolicyUrl ?? null,
    termsOfServiceUrl: plugin.manifest.termsOfServiceUrl ?? null,
    skills: plugin.skills.map((skill) => ({
      name: skill.name,
      description: skill.description,
      path: skill.file,
      enabled: !disabledSkills.has(skill.name),
    })),
    mcpServers: plugin.mcpServers.map((server) =>
      server.type === 'stdio'
        ? {
            name: server.name,
            transport: 'stdio' as const,
            command: server.command,
            args: server.args,
            envKeys: Object.keys(server.env),
            headerKeys: [],
          }
        : {
            name: server.name,
            transport: 'http' as const,
            url: server.url,
            envKeys: [],
            headerKeys: Object.keys(server.headers),
          },
    ),
    hooks: plugin.hooks.map((hook) => ({
      event: hook.event,
      command: hook.command,
      args: hook.args,
      failClosed: hook.failClosed,
    })),
    diagnostics: plugin.diagnostics,
    recentFailures,
  }
}

/** Hooks and stdio MCP servers run programs on this machine; a plugin that did not load is treated the same. */
function runsCode(plugin: LoadedPlugin) {
  return !plugin.ok || plugin.hooks.length > 0 || plugin.mcpServers.some((server) => server.type === 'stdio')
}

function handleInstallError(error: unknown): never {
  if (error instanceof HttpError) throw error
  if (error instanceof PluginInstallError) {
    throw new HttpError(error.status, error.message)
  }
  throw new HttpError(400, error instanceof Error ? error.message : String(error))
}

export function mountAgentPluginRoutes(
  app: App,
  { admin, hub, pluginRegistry, hookMonitor, pluginInstaller }: Services & { pluginInstaller: PluginInstaller },
) {
  function findInstalledOrThrow(name: string) {
    const { records } = pluginRegistry.listInstalled()
    const record = records.find((item) => item.name === name)
    if (!record) throw new HttpError(404, `Plugin "${name}" is not installed.`)
    return record
  }

  app.get('/api/plugins/agent', (c) => {
    const { records, registryError } = pluginRegistry.listInstalled()
    const plugins = records.map((record) =>
      toSummaryDTO(
        record.name,
        record.plugin,
        record.entry,
        record.pendingApproval,
        hookMonitor.recentFailures(record.name),
      ),
    )
    return c.json({ plugins, registryError })
  })

  app.get('/api/plugins/agent/:name', (c) => {
    const record = findInstalledOrThrow(c.req.param('name'))
    return c.json({
      plugin: toDetailDTO(
        record.name,
        record.plugin,
        record.entry,
        record.pendingApproval,
        hookMonitor.recentFailures(record.name),
      ),
    })
  })

  app.get('/api/plugins/agent/:name/icon', (c) => {
    const record = findInstalledOrThrow(c.req.param('name'))
    if (!record.plugin.ok || !record.plugin.icon) {
      throw new HttpError(404, 'Plugin has no icon.')
    }
    let bytes: Buffer
    try {
      bytes = readFileSync(record.plugin.icon)
    } catch {
      throw new HttpError(404, 'Plugin icon could not be read.')
    }
    const contentType = mimeForIcon(record.plugin.icon)
    const headers: Record<string, string> = {
      'Content-Type': contentType,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    }
    if (contentType === 'image/svg+xml') {
      headers['Content-Security-Policy'] = "default-src 'none'; style-src 'unsafe-inline'"
    }
    return new Response(new Uint8Array(bytes), { status: 200, headers })
  })

  app.post('/api/plugins/agent/preview', async (c) => {
    const body = await readJson(c)
    const source = typeof body?.source === 'string' ? body.source : ''
    try {
      const staged = await pluginInstaller.preview(source)
      const name = staged.plugin.ok ? staged.plugin.manifest.name : ''
      const { registry } = pluginRegistry.readRegistry()
      const alreadyInstalled = Boolean(name && registry.plugins[name])
      const dto: AgentPluginPreviewDTO = {
        previewId: staged.id,
        source: staged.source,
        ok: staged.plugin.ok,
        alreadyInstalled,
        plugin: toDetailDTO(name || 'preview', staged.plugin, { enabled: true, source: staged.source }, false, []),
      }
      return c.json(dto)
    } catch (error) {
      handleInstallError(error)
    }
  })

  app.post('/api/plugins/agent/install', async (c) => {
    const body = await readJson(c)
    const previewId = typeof body?.previewId === 'string' ? body.previewId : ''
    const staged = previewId ? pluginInstaller.getPreview(previewId) : null
    const strict =
      !staged ||
      !staged.plugin.ok ||
      staged.plugin.hooks.length > 0 ||
      staged.plugin.mcpServers.some((server) => server.type === 'stdio')
    const pluginLabel = staged?.plugin.ok ? staged.plugin.manifest.name : 'a plugin'
    const denied = await admin.verify(c, `Install plugin "${pluginLabel}" on this machine`, { strict })
    if (denied) return denied

    if (!previewId) throw new HttpError(400, 'Missing previewId.')
    try {
      const { name } = pluginInstaller.installFromPreview(previewId)
      hub.broadcast({ type: 'plugins' })
      const record = findInstalledOrThrow(name)
      return c.json({
        plugin: toDetailDTO(
          record.name,
          record.plugin,
          record.entry,
          record.pendingApproval,
          hookMonitor.recentFailures(record.name),
        ),
      })
    } catch (error) {
      handleInstallError(error)
    }
  })

  /**
   * Turning a plugin off and switching its skills need no code: they take away from what runs here.
   * Turning on a plugin that runs code on this machine (hooks or a stdio MCP server), or one that did
   * not load, still goes through the admin gate.
   */
  app.patch('/api/plugins/agent/:name', async (c) => {
    const name = c.req.param('name')
    const record = findInstalledOrThrow(name)
    const body = await readJson(c)
    if (!body || (typeof body.enabled !== 'boolean' && !Array.isArray(body.disabledSkills))) {
      throw new HttpError(400, 'Send enabled or disabledSkills.')
    }
    if (body.enabled === true && !record.entry.enabled && runsCode(record.plugin)) {
      const denied = await admin.verify(c, `Turn on plugin "${name}" on this machine`)
      if (denied) return denied
    }
    if (typeof body.enabled === 'boolean') {
      pluginRegistry.setEnabled(name, body.enabled)
    }
    if (Array.isArray(body.disabledSkills)) {
      const current = findInstalledOrThrow(name)
      const nextDisabled = new Set(body.disabledSkills.filter((s): s is string => typeof s === 'string'))
      const known = current.plugin.ok ? current.plugin.skills.map((s) => s.name) : []
      for (const skill of known) {
        pluginRegistry.setSkillEnabled(name, skill, !nextDisabled.has(skill))
      }
    }
    hub.broadcast({ type: 'plugins' })
    const updated = findInstalledOrThrow(name)
    return c.json({
      plugin: toDetailDTO(
        updated.name,
        updated.plugin,
        updated.entry,
        updated.pendingApproval,
        hookMonitor.recentFailures(updated.name),
      ),
    })
  })

  app.post(
    '/api/plugins/agent/:name/update',
    admin.require((c) => `Update plugin "${c.req.param('name')}" on this machine`),
    async (c) => {
      const name = c.req.param('name')
      try {
        const result = await pluginInstaller.updatePlugin(name)
        hub.broadcast({ type: 'plugins' })
        const updated = findInstalledOrThrow(name)
        return c.json({
          plugin: toDetailDTO(
            updated.name,
            updated.plugin,
            updated.entry,
            updated.pendingApproval,
            hookMonitor.recentFailures(updated.name),
          ),
          approvalRequired: result.approvalRequired,
          diff: result.diff,
        })
      } catch (error) {
        handleInstallError(error)
      }
    },
  )

  app.post(
    '/api/plugins/agent/:name/approve',
    admin.require((c) => `Approve updated hooks or MCP servers for plugin "${c.req.param('name')}"`, {
      strict: true,
    }),
    (c) => {
      const name = c.req.param('name')
      try {
        pluginInstaller.approvePlugin(name)
        hub.broadcast({ type: 'plugins' })
        const updated = findInstalledOrThrow(name)
        return c.json({
          plugin: toDetailDTO(
            updated.name,
            updated.plugin,
            updated.entry,
            updated.pendingApproval,
            hookMonitor.recentFailures(updated.name),
          ),
        })
      } catch (error) {
        handleInstallError(error)
      }
    },
  )

  /** Uninstalling takes code away from this machine, so it needs no code; the page confirms it first. */
  app.delete('/api/plugins/agent/:name', (c) => {
    const name = c.req.param('name')
    const keepData = c.req.query('keepData') === '1'
    try {
      pluginInstaller.uninstallPlugin(name, { keepData })
      hub.broadcast({ type: 'plugins' })
      return c.json({ ok: true })
    } catch (error) {
      handleInstallError(error)
    }
  })
}
