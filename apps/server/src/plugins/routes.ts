import { readFileSync } from 'node:fs'
import { readJsonBody as readJson } from '../http/body.ts'
import type { App, Services } from '../http/context.ts'
import { getProject } from '../projects/project-store.ts'
import { expandHome } from '../projects/folders.ts'
import { HttpError } from '../agent/agent.ts'
import type { McpServerInput } from '../types.ts'
import { MCP_CATALOG } from './mcp-catalog.ts'
import { mergeConnectors, mergePluginFromRecord, pluginServers, serversForConnectors } from './connectors.ts'
import { FEATURED_PLUGINS } from '../agent-plugins/featured.ts'

/**
 * The Plugins tab: MCP servers and skills on this terminal.
 *
 * Everything here is per terminal (docs/plan/plugins-and-models.md §1.5): the files live in this
 * machine's `~/.pi/agent` and in the project's `.pi/`. Through a hub the same paths work, because the
 * browser prefixes them with `/api/terminals/<id>` and the hub forwards to this desk unchanged.
 *
 * Reads are open to any paired device. Local-command (stdio) MCP servers, configs using `${VAR}` or
 * `!command` expansion, redirecting an existing server's credentials, and switching skills go through
 * the admin gate. Connecting plain HTTP MCP servers (no local command or expansion) works directly
 * from any signed-in device so Settings → Apps does not ask for a terminal code.
 */

/** True when a value contains no `${VAR}` or `!command` syntax that pi would expand or run. */
function hasNoPiExpansion(value: unknown): boolean {
  if (typeof value === 'string') return !value.includes('${') && !value.startsWith('!')
  if (Array.isArray(value)) return value.every(hasNoPiExpansion)
  if (value && typeof value === 'object') return Object.values(value).every(hasNoPiExpansion)
  return true
}

/**
 * True when an MCP entry only talks to an HTTP URL with literal values (no local command,
 * no `${VAR}` or `!command` expansion, and no custom oauth endpoint overrides).
 */
function isPlainHttpConfig(config: unknown): config is Record<string, unknown> {
  if (!config || typeof config !== 'object' || Array.isArray(config)) return false
  const record = config as Record<string, unknown>
  if (typeof record.url !== 'string' || !record.url.trim()) return false
  let parsed: URL
  try {
    parsed = new URL(record.url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false
  if (record.type === 'stdio') return false
  if (
    record.command !== undefined ||
    record.args !== undefined ||
    record.env !== undefined ||
    record.cwd !== undefined
  ) {
    return false
  }
  if (record.oauth !== undefined && typeof record.oauth !== 'boolean') return false
  return hasNoPiExpansion(record)
}

function hasStoredHeaders(config: Record<string, unknown>): boolean {
  return Boolean(config.headers && typeof config.headers === 'object' && Object.keys(config.headers).length > 0)
}

function urlOriginAndPath(url: string): string {
  const parsed = new URL(url)
  return `${parsed.origin}${parsed.pathname}`
}

/** A `SKILL.md`, for the detail view. */
function readSkillFile(path: string) {
  let text: string
  try {
    text = readFileSync(path, 'utf8')
  } catch {
    throw new HttpError(404, 'There is no skill at that path any more.')
  }
  return text
}

export function mountPluginRoutes(
  app: App,
  { db, hub, admin, mcp, skills, mcpOAuth, streams, pluginRegistry, agentDir }: Services,
) {
  /** The project a request is about, or 404. Its folder is where project-level config lives. */
  function projectFolder(id: string | undefined) {
    const project = getProject(db, id ?? '')
    if (!project) throw new HttpError(404, 'Project not found.')
    return expandHome(project.workspacePath)
  }

  /**
   * User-level MCP lives in the agent dir, so Settings → Apps can read and write it without a project.
   * A project scope still needs the project. Passing `projectId` keeps the old behavior.
   */
  function configDir(projectId: string | undefined, scope?: 'user' | 'project') {
    if (projectId) return projectFolder(projectId)
    if (scope === 'project') throw new HttpError(404, 'Project not found.')
    return agentDir
  }

  /** What the services refuse (a bad entry, a file that is not JSON) is the request's fault, not a crash. */
  function edit(work: () => void) {
    try {
      work()
    } catch (error) {
      if (error instanceof HttpError) throw error
      throw new HttpError(400, error instanceof Error ? error.message : String(error))
    }
  }

  /** Servers many people use, to add with one click instead of pasting JSON. */
  app.get('/api/plugins/mcp/catalog', (c) => c.json({ servers: MCP_CATALOG }))

  /**
   * Settings → Apps: the catalog, user-level servers and installed plugins as one list.
   * Read-only. Connecting still goes through the MCP and plugin routes, so the admin gate is unchanged.
   */
  app.get('/api/connectors', async (c) => {
    const refresh = c.req.query('refresh') === '1'
    const listed = await mcp.list(agentDir, refresh)
    const { records, registryError } = pluginRegistry.listInstalled()
    const merged = mergeConnectors({
      catalog: MCP_CATALOG,
      servers: serversForConnectors(listed.servers),
      plugins: records.map((record) => mergePluginFromRecord(record, pluginServers(listed.servers, record.name))),
      featured: FEATURED_PLUGINS,
    })
    const errors = [...listed.errors]
    if (registryError) errors.push(registryError)
    return c.json({ ...merged, errors })
  })

  // MCP servers. `refresh=1` asks pi to reconnect instead of using the answer it gave a moment ago.
  app.get('/api/plugins/mcp', async (c) => {
    const projectId = c.req.query('projectId')
    const cwd = projectId ? projectFolder(projectId) : agentDir
    return c.json(await mcp.list(cwd, c.req.query('refresh') === '1'))
  })

  app.put('/api/plugins/mcp/:name', async (c) => {
    const name = c.req.param('name')
    const body = await readJson(c)
    const scope = body?.scope === 'project' ? 'project' : 'user'
    const cwd = configDir(typeof body?.projectId === 'string' ? body.projectId : undefined, scope)
    const nextConfig = body?.config
    const existing = mcp.getConfig(cwd, name, scope)
    const redirectsCredentials =
      existing !== null &&
      isPlainHttpConfig(existing) &&
      isPlainHttpConfig(nextConfig) &&
      urlOriginAndPath(String(nextConfig.url)) !== urlOriginAndPath(String(existing.url)) &&
      (hasStoredHeaders(existing) || mcpOAuth.signedIn(cwd, name))
    const needsAdmin =
      !isPlainHttpConfig(nextConfig) || (existing !== null && !isPlainHttpConfig(existing)) || redirectsCredentials
    if (needsAdmin) {
      const denied = await admin.verify(c, `Change the MCP server "${name}" on this machine`)
      if (denied) return denied
    }
    const input: McpServerInput = {
      name,
      scope,
      config: (nextConfig ?? {}) as Record<string, unknown>,
    }
    edit(() => mcp.save(cwd, input))
    hub.broadcast({ type: 'plugins' })
    return c.json(await mcp.list(cwd, true))
  })

  app.delete(
    '/api/plugins/mcp/:name',
    admin.require((c) => `Remove the MCP server "${c.req.param('name')}" from this machine`),
    async (c) => {
      const scope = c.req.query('scope') === 'project' ? 'project' : 'user'
      const cwd = configDir(c.req.query('projectId'), scope)
      edit(() => mcp.remove(cwd, c.req.param('name'), scope))
      hub.broadcast({ type: 'plugins' })
      return c.json(await mcp.list(cwd, true))
    },
  )

  /** On or off without removing the entry. Turning a stdio server back on still needs admin confirmation. */
  app.patch('/api/plugins/mcp/:name', async (c) => {
    const name = c.req.param('name')
    const body = await readJson(c)
    const scope = body?.scope === 'project' ? 'project' : 'user'
    const cwd = configDir(typeof body?.projectId === 'string' ? body.projectId : undefined, scope)
    if (typeof body?.enabled !== 'boolean') return c.json({ error: 'Send whether the server is enabled.' }, 400)
    const enabled = body.enabled
    const existing = mcp.getConfig(cwd, name, scope)
    if (enabled && (!existing || !isPlainHttpConfig(existing))) {
      const denied = await admin.verify(c, `Switch the MCP server "${name}"`)
      if (denied) return denied
    }
    edit(() => mcp.setEnabled(cwd, name, scope, enabled))
    hub.broadcast({ type: 'plugins' })
    return c.json(await mcp.list(cwd, true))
  })

  // Skills.
  app.get('/api/plugins/skills', async (c) => {
    const cwd = projectFolder(c.req.query('projectId'))
    return c.json({ ...(await skills.list(cwd)), projectSkills: skills.projectSkills(cwd) })
  })

  app.get('/api/plugins/skills/file', async (c) => {
    const cwd = projectFolder(c.req.query('projectId'))
    const path = c.req.query('path') ?? ''
    const { skills: list } = await skills.list(cwd)
    const skill = list.find((item) => item.path === path)
    // Only a skill pi already loaded can be read: the query cannot name any other file.
    if (!skill) throw new HttpError(404, 'That is not a skill pi loaded.')
    return c.json({ skill, content: readSkillFile(skill.path) })
  })

  app.patch('/api/plugins/skills', admin.require('Switch a skill on this machine'), async (c) => {
    const body = await readJson(c)
    const cwd = projectFolder(typeof body?.projectId === 'string' ? body.projectId : undefined)
    if (typeof body?.path !== 'string' || typeof body.enabled !== 'boolean') {
      return c.json({ error: 'Send the skill path and whether it is enabled.' }, 400)
    }
    await skills.setEnabled(cwd, body.path, body.enabled).catch((error: unknown) => {
      throw new HttpError(400, error instanceof Error ? error.message : String(error))
    })
    hub.broadcast({ type: 'plugins' })
    return c.json({ ...(await skills.list(cwd)), projectSkills: skills.projectSkills(cwd) })
  })

  // Signing in to an OAuth-protected HTTP server (docs/plan/plugins-and-models.md, D6).
  //
  // Starting one listens on this machine's loopback, as `pi mcp login` does: a browser that runs here
  // finishes without pasting anything, and any other browser pastes the address bar back. The flow
  // spans several requests, so the pending sign-in lives in the service, keyed by its id.

  // Plain HTTP OAuth sign-in does not execute code on this machine: the user authorizes it in their
  // browser, so any signed-in device can start and finish it without a terminal code. Custom oauth
  // config blocks or `${VAR}` / `!command` expansions still go through the admin gate.
  app.post('/api/plugins/mcp/:name/sign-in', async (c) => {
    const name = c.req.param('name')
    const body = await readJson(c)
    const hasProject = typeof body?.projectId === 'string'
    const cwd = configDir(hasProject ? (body!.projectId as string) : undefined)
    const existing = (hasProject ? mcp.getConfig(cwd, name, 'project') : null) ?? mcp.getConfig(cwd, name, 'user')
    if (existing && !isPlainHttpConfig(existing)) {
      const denied = await admin.verify(c, `Sign in to the MCP server "${name}" on this machine`)
      if (denied) return denied
    }
    const started = await mcpOAuth.start(cwd, name, () => hub.broadcast({ type: 'plugins' }))
    if ('error' in started) return c.json({ error: started.error }, 400)
    return c.json(started)
  })

  /** The redirect URL from the browser's address bar; the sign-in continues in the background. */
  app.post('/api/plugins/mcp/sign-in/:id/paste', async (c) => {
    const body = await readJson(c)
    const url = typeof body?.url === 'string' ? body.url.trim() : ''
    if (!url) return c.json({ error: 'Paste the address bar URL from the browser.' }, 400)
    const result = mcpOAuth.paste(c.req.param('id'), url)
    if ('error' in result) return c.json({ error: result.error }, 400)
    return c.json({ ok: true })
  })

  /** The same answer as the stream below, once: `pending`, `done`, or `failed` with the reason. */
  app.get('/api/plugins/mcp/sign-in/:id', (c) => {
    const status = mcpOAuth.status(c.req.param('id'))
    return 'error' in status ? c.json(status, 404) : c.json(status)
  })

  /** `pending`, `done`, or `failed` with the reason, as server-sent events. */
  app.get('/api/plugins/mcp/sign-in/:id/stream', (c) => {
    const id = c.req.param('id')
    return streams.open(c, {
      initial: () => ({ event: 'status', data: mcpOAuth.status(id) }),
      // The service broadcasts `plugins` whenever a sign-in moves on, so nothing polls here.
      subscribe(send) {
        let last = JSON.stringify(mcpOAuth.status(id))
        return hub.subscribeGlobal((event) => {
          if (event.type !== 'plugins') return
          const status = mcpOAuth.status(id)
          const text = JSON.stringify(status)
          if (text === last) return
          last = text
          send('status', status)
        })
      },
    })
  })

  app.delete('/api/plugins/mcp/sign-in/:id', (c) => {
    mcpOAuth.cancel(c.req.param('id'))
    return c.json({ ok: true })
  })

  /** Deletes the stored tokens, as `pi mcp logout` does. Admin action: it changes this machine. */
  app.delete(
    '/api/plugins/mcp/:name/credentials',
    admin.require((c) => `Sign out of the MCP server "${c.req.param('name')}" on this machine`),
    async (c) => {
      const cwd = configDir(c.req.query('projectId'))
      const result = mcpOAuth.signOut(cwd, c.req.param('name'))
      if ('error' in result) return c.json({ error: result.error }, 400)
      hub.broadcast({ type: 'plugins' })
      return c.json(await mcp.list(cwd, true))
    },
  )
}
