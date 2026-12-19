import { existsSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { getPackageDir } from '@earendil-works/pi-coding-agent'
import { McpAuthRequiredError, McpClient, StdioTransport, StreamableHttpTransport } from '@earendil-works/pi-mcp'
import type { LoadedPluginOk } from '../agent-plugins/load.ts'
import { piServerNameKey, sanitizePiServerName, type PluginMcpServer } from '../agent-plugins/mcp-config.ts'
import type { PluginRegistry } from '../agent-plugins/registry.ts'
import type { McpServerDTO, McpServerInput, McpServerState } from '../types.ts'
import { filesMark, readJsonObject, writeJsonObject } from './json-file.ts'

/**
 * MCP servers, as the desk sees them: the entries in this machine's `mcp.json` files, plus what pi
 * says when it connects to them.
 *
 * pi keeps its MCP reader to itself (only `createMcpExtension` is exported), so the connection check
 * runs pi's own `pi mcp list --json` in a child process — the same code `pi mcp list` runs, with the
 * same state names. Configuration is written here, in the shape every MCP client uses.
 * See docs/plan/plugins-and-models.md.
 */

/** Stands in for a secret in anything sent to a browser. Sending it back keeps the stored value. */
export const SECRET_MASK = '••••'

const PROBE_TIMEOUT_MS = 20_000
/** A probe starts every enabled server, so its answer is reused for a moment. */
const PROBE_TTL_MS = 15_000

type Scope = 'user' | 'project'

type ProbeServer = {
  name: string
  scope?: Scope
  source?: string
  enabled?: boolean
  exposure?: string
  transport?: string
  state?: string
  tools?: string[]
  toolExposure?: Record<string, string>
  resources?: boolean
  error?: string
  authProvider?: string
}

type Probe = { servers: ProbeServer[]; errors: string[] }

type Cached = { key: string; at: number; probe: Promise<Probe> }

const isSecretReference = (value: string) => /^\$\{[A-Za-z_][A-Za-z0-9_]*\}$/.test(value) || value.startsWith('!')

/**
 * A copy of `config` whose `env` and `headers` values are masked. Every literal value is treated as
 * private, as other clients do: the desk cannot tell a path from a token, and showing a token once is
 * enough. `${VAR}` references and `!command` values are not secrets and stay readable.
 */
export function maskConfig(config: Record<string, unknown>): Record<string, unknown> {
  const copy = structuredClone(config)
  for (const key of ['env', 'headers']) {
    const values = copy[key]
    if (!values || typeof values !== 'object' || Array.isArray(values)) continue
    const masked: Record<string, string> = {}
    for (const [name, value] of Object.entries(values as Record<string, unknown>)) {
      if (typeof value !== 'string') continue
      masked[name] = isSecretReference(value) ? value : SECRET_MASK
    }
    copy[key] = masked
  }
  return copy
}

/** Puts back the stored secret wherever the edit form sent the mask. */
function unmaskConfig(next: Record<string, unknown>, existing: Record<string, unknown>) {
  for (const key of ['env', 'headers']) {
    const values = next[key]
    if (!values || typeof values !== 'object' || Array.isArray(values)) continue
    const before = (existing[key] ?? {}) as Record<string, unknown>
    for (const [name, value] of Object.entries(values as Record<string, unknown>)) {
      if (value === SECRET_MASK && typeof before[name] === 'string')
        (values as Record<string, unknown>)[name] = before[name]
    }
  }
  return next
}

function serverNames(file: Record<string, unknown>): Record<string, Record<string, unknown>> {
  const servers = file.mcpServers
  if (!servers || typeof servers !== 'object' || Array.isArray(servers)) return {}
  const out: Record<string, Record<string, unknown>> = {}
  for (const [name, config] of Object.entries(servers as Record<string, unknown>)) {
    if (config && typeof config === 'object' && !Array.isArray(config)) out[name] = config as Record<string, unknown>
  }
  return out
}

const STATE_NAMES: Record<string, McpServerState> = {
  connected: 'connected',
  connecting: 'connecting',
  disconnected: 'disconnected',
  'needs-auth': 'needs-auth',
  failed: 'failed',
  closed: 'disconnected',
  disabled: 'disabled',
}

const EXPOSURES = new Set(['codemode', 'deferred', 'direct', 'hidden'])

export type McpServiceOptions = {
  /** pi's config directory: `mcp.json` lives here. */
  agentDir: string
  /** Runs a command the desk's sessions would inherit, for the probe. */
  env?: Record<string, string | undefined>
  /** Whether tokens for a server are stored in `mcp-auth.json`; the sign-in service knows. */
  signedIn?: (cwd: string, name: string) => boolean
  /** Installed Agent Plugins on this machine, whose MCP servers also appear read-only here. */
  pluginRegistry?: PluginRegistry
}

export function createMcpService({ agentDir, env = process.env, signedIn, pluginRegistry }: McpServiceOptions) {
  let cached: Cached | null = null
  let cachedPluginProbes: { key: string; at: number; results: Map<string, ProbeServer> } | null = null

  const userFile = () => join(agentDir, 'mcp.json')
  const projectFile = (cwd: string) => join(cwd, '.pi', 'mcp.json')
  const filesOf = (cwd: string) => [
    userFile(),
    projectFile(cwd),
    ...(pluginRegistry ? [pluginRegistry.registryPath()] : []),
  ]
  const fileOf = (cwd: string, scope: Scope) => (scope === 'project' ? projectFile(cwd) : userFile())

  /** `pi` as this install ships it: run with the same runtime, pointed at the same config folder. */
  function piCommand(): { command: string[]; env: Record<string, string | undefined> } {
    return {
      command: [process.execPath, join(getPackageDir(), 'dist', 'bundle', 'cli.js')],
      env: { ...env, PI_CODING_AGENT_DIR: agentDir },
    }
  }

  /** The JSON `pi mcp list --json` printed, even when a server made it print something first. */
  function parseProbe(text: string): Probe | null {
    const start = text.search(/\{\s*"servers"/)
    if (start < 0) return null
    try {
      const parsed = JSON.parse(text.slice(start)) as Partial<Probe>
      return { servers: Array.isArray(parsed.servers) ? parsed.servers : [], errors: parsed.errors ?? [] }
    } catch {
      return null
    }
  }

  async function runProbe(cwd: string): Promise<Probe> {
    const { command, env: probeEnv } = piCommand()
    let output = ''
    try {
      const proc = Bun.spawn([...command, 'mcp', 'list', '--json'], {
        cwd,
        env: probeEnv,
        stdin: 'ignore',
        stdout: 'pipe',
        stderr: 'pipe',
      })
      // A server that never answers would hang the list; the timeout closes it and keeps what it said.
      const timer = setTimeout(() => proc.kill(), PROBE_TIMEOUT_MS)
      try {
        output = await new Response(proc.stdout).text()
        await proc.exited
      } finally {
        clearTimeout(timer)
      }
    } catch (error) {
      return { servers: [], errors: [`Could not run pi to check the servers: ${describe(error)}`] }
    }
    const parsed = parseProbe(output)
    if (parsed) return parsed
    return { servers: [], errors: ['pi did not report the MCP servers. Check that the pi command works here.'] }
  }

  /** Connects to the configured servers (in a child process) and reports what it found. */
  function probe(cwd: string, refresh = false): Promise<Probe> {
    const key = `${cwd}|${filesMark(filesOf(cwd))}`
    if (!refresh && cached && cached.key === key && Date.now() - cached.at < PROBE_TTL_MS) return cached.probe
    const probePromise = runProbe(cwd).catch((error: unknown) => ({
      servers: [],
      errors: [describe(error)],
    }))
    cached = { key, at: Date.now(), probe: probePromise }
    return probePromise
  }

  async function probeOnePluginServer(
    piName: string,
    server: PluginMcpServer,
    plugin: LoadedPluginOk,
  ): Promise<ProbeServer> {
    const client = new McpClient({ name: 'agent-desk-probe', version: '1.0.0', requestTimeoutMs: 10_000 })
    const transport =
      server.type === 'stdio'
        ? (() => {
            mkdirSync(plugin.dataDir, { recursive: true })
            const cleanEnv: Record<string, string> = {}
            for (const [k, v] of Object.entries(env)) {
              if (v !== undefined) cleanEnv[k] = v
            }
            return new StdioTransport({
              command: server.command,
              args: server.args,
              cwd: server.cwd,
              env: {
                ...cleanEnv,
                ...server.env,
                PLUGIN_ROOT: plugin.root,
                PLUGIN_DATA: plugin.dataDir,
              },
              stderr: 'pipe',
            })
          })()
        : new StreamableHttpTransport({
            url: server.url,
            headers: server.headers,
            openGetStream: false,
          })
    try {
      const timer = setTimeout(() => {
        void client.close().catch(() => {})
      }, 10_000)
      try {
        const init = await client.connect(transport)
        const tools = init.capabilities?.tools ? (await client.listTools()).map((t) => t.name) : []
        return {
          name: piName,
          enabled: true,
          exposure: 'codemode',
          state: 'connected',
          tools,
          resources: Boolean(init.capabilities?.resources),
        }
      } finally {
        clearTimeout(timer)
        await client.close().catch(() => {})
      }
    } catch (error) {
      if (error instanceof McpAuthRequiredError) {
        return { name: piName, enabled: true, exposure: 'codemode', state: 'needs-auth' }
      }
      return {
        name: piName,
        enabled: true,
        exposure: 'codemode',
        state: 'failed',
        error: describe(error),
      }
    }
  }

  async function probePluginServers(
    entries: { piName: string; server: PluginMcpServer; plugin: LoadedPluginOk }[],
    refresh: boolean,
  ): Promise<Map<string, ProbeServer>> {
    if (!entries.length) return new Map()
    const key = entries.map(({ piName, plugin }) => `${piName}:${filesMark([join(plugin.root, 'mcp.json')])}`).join('|')
    if (
      !refresh &&
      cachedPluginProbes &&
      cachedPluginProbes.key === key &&
      Date.now() - cachedPluginProbes.at < PROBE_TTL_MS
    ) {
      return cachedPluginProbes.results
    }
    const pairs = await Promise.all(
      entries.map(
        async ({ piName, server, plugin }) => [piName, await probeOnePluginServer(piName, server, plugin)] as const,
      ),
    )
    const results = new Map(pairs)
    cachedPluginProbes = { key, at: Date.now(), results }
    return results
  }

  /** Everything the MCP tab lists: configuration from the files, state from the probe. */
  async function list(cwd: string, refresh = false): Promise<{ servers: McpServerDTO[]; errors: string[] }> {
    const files: [Scope, string][] = [
      ['user', userFile()],
      ['project', projectFile(cwd)],
    ]
    const configured: { scope: Scope; file: string; name: string; config: Record<string, unknown> }[] = []
    const errors: string[] = []
    for (const [scope, file] of files) {
      let entries: Record<string, Record<string, unknown>>
      try {
        entries = serverNames(readJsonObject(file))
      } catch (error) {
        errors.push(describe(error))
        continue
      }
      for (const [name, config] of Object.entries(entries)) configured.push({ scope, file, name, config })
    }

    const seenKeys = new Set(configured.map((entry) => piServerNameKey(entry.name)))
    const pluginEntries: { piName: string; server: PluginMcpServer; plugin: LoadedPluginOk }[] = []
    if (pluginRegistry) {
      for (const { plugin } of pluginRegistry.listEnabled()) {
        for (const server of plugin.mcpServers) {
          const piName = sanitizePiServerName(plugin.manifest.name, server.name)
          const key = piServerNameKey(piName)
          if (seenKeys.has(key)) continue
          seenKeys.add(key)
          pluginEntries.push({ piName, server, plugin })
        }
      }
    }

    const [probed, pluginProbed] = await Promise.all([probe(cwd, refresh), probePluginServers(pluginEntries, refresh)])
    errors.push(...probed.errors)
    const byName = new Map(probed.servers.map((server) => [server.name, server]))

    const servers = configured.map(({ scope, file, name, config }): McpServerDTO => {
      const report = byName.get(name)
      const enabled = config.enabled !== false && (report?.enabled ?? true)
      const url = typeof config.url === 'string' ? config.url : null
      const command = typeof config.command === 'string' ? config.command : null
      const args = Array.isArray(config.args) ? config.args.filter((arg) => typeof arg === 'string') : []
      const exposure = typeof config.exposure === 'string' ? config.exposure : (report?.exposure ?? 'codemode')
      const state = !enabled ? 'disabled' : (STATE_NAMES[report?.state ?? ''] ?? 'unknown')
      const tools = (report?.tools ?? []).map((tool) => {
        const override = report?.toolExposure?.[tool]
        return {
          name: tool,
          exposure: (override && EXPOSURES.has(override) ? override : exposure) as McpServerDTO['exposure'],
        }
      })
      return {
        name,
        scope,
        source: file,
        enabled,
        exposure: EXPOSURES.has(exposure) ? (exposure as McpServerDTO['exposure']) : 'codemode',
        transport: url ? 'http' : 'stdio',
        command: command ? [command, ...args].join(' ') : null,
        url,
        description: typeof config.description === 'string' ? config.description : null,
        state,
        error: state === 'connected' || state === 'disabled' ? null : (report?.error ?? null),
        tools,
        resources: report?.resources === true,
        authProvider: report?.authProvider ?? null,
        // Only an OAuth server can sign in from here: HTTP, and no fixed Authorization header.
        oauth: Boolean(url) && !keysOf(config.headers).some((header) => header.toLowerCase() === 'authorization'),
        signedIn: signedIn?.(cwd, name) ?? false,
        envKeys: keysOf(config.env),
        headerKeys: keysOf(config.headers),
        config: maskConfig(config),
      }
    })

    for (const { piName, server, plugin } of pluginEntries) {
      const report = pluginProbed.get(piName)
      const state = STATE_NAMES[report?.state ?? ''] ?? 'unknown'
      const rawConfig: Record<string, unknown> =
        server.type === 'stdio'
          ? {
              type: 'stdio',
              command: server.command,
              args: server.args,
              env: server.env,
              cwd: server.cwd,
            }
          : {
              type: 'streamable-http',
              url: server.url,
              headers: server.headers,
            }
      const mcpFile = join(plugin.root, 'mcp.json')
      servers.push({
        name: piName,
        scope: 'user',
        pluginName: plugin.manifest.name,
        source: existsSync(mcpFile) ? mcpFile : plugin.root,
        enabled: true,
        exposure: 'codemode',
        transport: server.type === 'stdio' ? 'stdio' : 'http',
        command: server.type === 'stdio' ? [server.command, ...server.args].join(' ') : null,
        url: server.type === 'streamable-http' ? server.url : null,
        description: null,
        state,
        error: state === 'connected' ? null : (report?.error ?? null),
        tools: (report?.tools ?? []).map((tool) => ({ name: tool, exposure: 'codemode' })),
        resources: report?.resources === true,
        authProvider: null,
        oauth: false,
        signedIn: false,
        envKeys: server.type === 'stdio' ? Object.keys(server.env) : [],
        headerKeys: server.type === 'streamable-http' ? Object.keys(server.headers) : [],
        config: maskConfig(rawConfig),
      })
    }

    return { servers, errors }
  }

  function requireName(name: unknown): string {
    if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(name)) {
      throw new Error('A server name is letters, digits, `_` and `-`, up to 64 characters.')
    }
    return name
  }

  function validate(config: unknown): Record<string, unknown> {
    if (!config || typeof config !== 'object' || Array.isArray(config))
      throw new Error('Send the server configuration.')
    const next = structuredClone(config) as Record<string, unknown>
    const url = next.url
    const command = next.command
    if (typeof url === 'string' && url.trim()) {
      let parsed: URL
      try {
        parsed = new URL(url)
      } catch {
        throw new Error('The server URL is not a URL.')
      }
      if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:')
        throw new Error('The server URL must be http or https.')
      delete next.command
      delete next.args
    } else if (typeof command === 'string' && command.trim()) {
      next.command = command.trim()
      if (next.args !== undefined) {
        if (!Array.isArray(next.args) || next.args.some((arg) => typeof arg !== 'string')) {
          throw new Error('Arguments are a list of strings.')
        }
      }
      delete next.url
      delete next.headers
      delete next.oauth
    } else {
      throw new Error('A server needs a command (stdio) or a url (HTTP).')
    }
    if (next.exposure !== undefined && !EXPOSURES.has(String(next.exposure))) {
      throw new Error('Exposure is codemode, deferred, direct or hidden.')
    }
    for (const key of ['env', 'headers']) {
      const values = next[key]
      if (values === undefined) continue
      if (!values || typeof values !== 'object' || Array.isArray(values)) throw new Error(`${key} is name/value pairs.`)
      for (const [name, value] of Object.entries(values as Record<string, unknown>)) {
        if (typeof value !== 'string') throw new Error(`${key}.${name} must be text.`)
      }
    }
    return next
  }

  /** Adds or replaces one server in the user's or the project's `mcp.json`. */
  function save(cwd: string, input: McpServerInput): McpServerDTO | null {
    const name = requireName(input.name)
    const scope: Scope = input.scope === 'project' ? 'project' : 'user'
    const file = fileOf(cwd, scope)
    const next = validate(input.config)
    const document = readJsonObject(file)
    const servers = { ...serverNames(document) }
    const existing = servers[name]
    servers[name] = existing ? unmaskConfig(next, existing) : next
    writeJsonObject(file, { ...document, mcpServers: servers })
    cached = null
    return null
  }

  /** Turns a server off without removing it (`enabled: false`), or back on. */
  function setEnabled(cwd: string, name: string, scope: Scope, enabled: boolean) {
    const file = fileOf(cwd, scope)
    const document = readJsonObject(file)
    const servers = serverNames(document)
    const existing = servers[name]
    if (!existing) throw new Error(`There is no MCP server named "${name}" in ${file}.`)
    const config = { ...existing }
    if (enabled) delete config.enabled
    else config.enabled = false
    servers[name] = config
    writeJsonObject(file, { ...document, mcpServers: servers })
    cached = null
  }

  function remove(cwd: string, name: string, scope: Scope) {
    const file = fileOf(cwd, scope)
    const document = readJsonObject(file)
    const servers = serverNames(document)
    if (!servers[name]) throw new Error(`There is no MCP server named "${name}" in ${file}.`)
    delete servers[name]
    writeJsonObject(file, { ...document, mcpServers: servers })
    cached = null
  }

  /** The stored entry for one server, or null when it is not in that file. */
  function getConfig(cwd: string, name: string, scope: Scope): Record<string, unknown> | null {
    const existing = serverNames(readJsonObject(fileOf(cwd, scope)))[name]
    return existing ? structuredClone(existing) : null
  }

  return { list, getConfig, save, setEnabled, remove }
}

/** Names of `env` or `headers` entries. Their values stay on this machine. */
function keysOf(value: unknown): string[] {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  return Object.keys(value as Record<string, unknown>)
}

function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}

/** The service behind the Plugins tab's MCP list. */
export type McpService = ReturnType<typeof createMcpService>
