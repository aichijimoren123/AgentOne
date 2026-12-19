import type { InstalledPluginRecord, PluginSource } from '../agent-plugins/registry.ts'
import { FEATURED_PLUGINS, type FeaturedPlugin } from '../agent-plugins/featured.ts'
import {
  CONNECTOR_CATEGORIES,
  MCP_CATALOG,
  type ConnectorCategory,
  type McpCatalogAuth,
  type McpCatalogEntry,
} from './mcp-catalog.ts'

/**
 * One list for Settings → Apps (docs/plan/settings-apps.md): the MCP catalog, user-level servers that
 * are not in it, recommended Agent Plugins, and the plugins installed on this machine.
 *
 * Matching a catalog entry to a server is by URL, not by name: people rename servers, and a key in the
 * query string (Exa) is still the same server. Plugin MCP servers are not listed on their own; the
 * plugin row is the one place they show.
 */

export type ConnectorKind = 'mcp-catalog' | 'mcp-custom' | 'plugin-featured' | 'plugin-installed'

export type ConnectorState =
  'available' | 'connected' | 'needs-auth' | 'failed' | 'disabled' | 'pending-approval' | 'checking'

export type ConnectorAuthKind = 'none' | 'oauth' | 'token' | 'key'

export type ConnectorDTO = {
  id: string
  kind: ConnectorKind
  name: string
  description: string | null
  publisher: string | null
  category: ConnectorCategory | null
  icon: { kind: 'bundled'; key: string } | { kind: 'plugin'; name: string } | null
  state: ConnectorState
  error: string | null
  mcp?: {
    name: string
    url: string | null
    auth: ConnectorAuthKind
    toolCount: number
    tools: string[]
    tokenHeader?: string
    tokenPrefix?: string
    keyParam?: string
    hint?: string | null
  }
  plugin?: {
    name: string
    source?: string
    hasHooks: boolean
    pendingApproval: boolean
    /** The MCP servers it brings, as the probe found them. The plugin's detail lists them with their tools. */
    servers?: ConnectorPluginServer[]
  }
  keywords: string[]
}

/** One MCP server a plugin brings: its pi name, how it is doing, and the tools it offers. */
export type ConnectorPluginServer = {
  name: string
  state: ConnectorState
  error: string | null
  tools: string[]
}

export type ConnectorList = {
  items: ConnectorDTO[]
  connectedCount: number
  categories: { id: ConnectorCategory; label: string }[]
}

/** The slice of an MCP server `mergeConnectors` reads. Plugin servers are left out by the caller. */
export type MergeServer = {
  name: string
  url: string | null
  enabled: boolean
  state: string
  error: string | null
  oauth: boolean
  signedIn: boolean
  tools: { name: string }[]
  description: string | null
  headerKeys: string[]
}

export type MergePlugin = {
  name: string
  /** `displayName` from plugin.json; the row and the detail read it before the package name. */
  displayName?: string | null
  enabled: boolean
  pendingApproval: boolean
  ok: boolean
  description: string | null
  publisher: string | null
  source?: string
  hasHooks: boolean
  skillNames: string[]
  error: string | null
  hasIcon: boolean
  servers?: ConnectorPluginServer[]
}

/** The host, scheme and path. The query (an API key) and a trailing slash do not make a second server. */
export function canonicalMcpUrl(url: string): string {
  const trimmed = url.trim()
  try {
    const parsed = new URL(trimmed)
    parsed.hash = ''
    parsed.search = ''
    const path = parsed.pathname.replace(/\/+$/, '')
    return `${parsed.protocol}//${parsed.host}${path === '/' ? '' : path}`.toLowerCase()
  } catch {
    const bare = trimmed.split(/[?#]/)[0] ?? trimmed
    return bare.replace(/\/+$/, '').toLowerCase()
  }
}

export function mergeConnectors(input: {
  catalog?: readonly McpCatalogEntry[]
  servers: readonly MergeServer[]
  plugins?: readonly MergePlugin[]
  featured?: readonly FeaturedPlugin[]
}): ConnectorList {
  const catalog = input.catalog ?? MCP_CATALOG
  const featured = input.featured ?? FEATURED_PLUGINS
  const plugins = input.plugins ?? []
  const used = new Set<MergeServer>()
  const items: ConnectorDTO[] = []

  for (const entry of catalog) {
    const server = input.servers.find((candidate) => {
      if (used.has(candidate) || !candidate.url) return false
      return canonicalMcpUrl(candidate.url) === canonicalMcpUrl(entry.url)
    })
    if (server) used.add(server)
    items.push(catalogItem(entry, server ?? null))
  }

  const installedNames = new Set(plugins.map((plugin) => plugin.name))
  for (const plugin of featured) {
    if (installedNames.has(plugin.id)) continue
    items.push(featuredItem(plugin))
  }

  const featuredById = new Map(featured.map((plugin) => [plugin.id, plugin]))
  const installed = [...plugins].sort((a, b) => a.name.localeCompare(b.name))
  for (const plugin of installed) items.push(installedItem(plugin, featuredById.get(plugin.name) ?? null))

  const custom = input.servers.filter((server) => !used.has(server)).sort((a, b) => a.name.localeCompare(b.name))
  for (const server of custom) items.push(customItem(server))

  const present = new Set(items.map((item) => item.category).filter((id): id is ConnectorCategory => id !== null))
  return {
    items,
    connectedCount: items.filter((item) => item.state === 'connected').length,
    categories: CONNECTOR_CATEGORIES.filter((category) => present.has(category.id)).map((category) => ({
      id: category.id,
      label: category.label,
    })),
  }
}

/** User-level servers the desk wrote itself. A plugin's servers stay on the plugin row. */
export function serversForConnectors<T extends MergeServer & { scope: 'user' | 'project'; pluginName?: string | null }>(
  servers: readonly T[],
): MergeServer[] {
  return servers.filter((server) => server.scope === 'user' && !server.pluginName)
}

/**
 * A plugin's MCP servers from the MCP list (`pluginName` set), shaped for its row. The list probes them like
 * any other server, so state and tools come from there.
 */
export function pluginServers(
  servers: readonly (MergeServer & { pluginName?: string | null })[],
  pluginName: string,
): ConnectorPluginServer[] {
  return servers
    .filter((server) => server.pluginName === pluginName)
    .map((server) => {
      const state = mcpState(server, 'none')
      return {
        name: server.name,
        state,
        error: state === 'connected' || state === 'disabled' ? null : server.error,
        tools: server.tools.map((tool) => tool.name),
      }
    })
}

export function mergePluginFromRecord(
  record: InstalledPluginRecord,
  servers: ConnectorPluginServer[] = [],
): MergePlugin {
  const plugin = record.plugin
  const manifest = plugin.ok ? plugin.manifest : null
  const source = formatPluginSource(record.entry.source)
  const author = manifest?.author && typeof manifest.author === 'object' ? manifest.author.name : null
  const errors = plugin.ok
    ? []
    : plugin.diagnostics.filter((item) => item.level === 'error').map((item) => item.message)
  return {
    name: record.name,
    displayName: manifest?.displayName?.trim() || null,
    enabled: record.entry.enabled,
    pendingApproval: record.pendingApproval,
    ok: plugin.ok,
    description: manifest?.description ?? null,
    publisher: author?.trim() || source,
    source: source ?? undefined,
    hasHooks: plugin.ok && plugin.hooks.length > 0,
    skillNames: plugin.ok ? plugin.skills.map((skill) => skill.name) : [],
    error: errors.length > 0 ? errors.join(' ') : null,
    hasIcon: plugin.ok && plugin.icon !== null,
    servers,
  }
}

export function formatPluginSource(source: PluginSource | undefined): string | null {
  if (!source) return null
  if (source.kind === 'local') return source.path
  try {
    const url = new URL(source.url)
    if (url.hostname === 'github.com') {
      const [owner, repo] = url.pathname.split('/').filter(Boolean)
      if (owner && repo) {
        const sub = source.subdir ? `/${source.subdir}` : ''
        const ref = source.ref ? `#${source.ref}` : ''
        return `github:${owner}/${repo.replace(/\.git$/, '')}${sub}${ref}`
      }
    }
  } catch {
    // A URL pi stored that is not a URL still shows as itself.
  }
  return source.url
}

function authKind(auth: McpCatalogAuth): ConnectorAuthKind {
  return auth.kind
}

function authFields(
  auth: McpCatalogAuth,
  hint: string | null,
): Pick<NonNullable<ConnectorDTO['mcp']>, 'tokenHeader' | 'tokenPrefix' | 'keyParam' | 'hint'> {
  return {
    ...(auth.kind === 'token' ? { tokenHeader: auth.header, tokenPrefix: auth.prefix } : {}),
    ...(auth.kind === 'key' ? { keyParam: auth.param } : {}),
    hint,
  }
}

function mcpState(server: MergeServer, auth: ConnectorAuthKind): ConnectorState {
  if (!server.enabled || server.state === 'disabled') return 'disabled'
  if (server.state === 'failed') return 'failed'
  if (server.state === 'needs-auth' || (auth === 'oauth' && !server.signedIn)) return 'needs-auth'
  if (server.state === 'connected') return 'connected'
  if (server.state === 'disconnected' && server.error) return 'failed'
  return 'checking'
}

function catalogItem(entry: McpCatalogEntry, server: MergeServer | null): ConnectorDTO {
  const auth = authKind(entry.auth)
  return {
    id: `mcp:${entry.id}`,
    kind: 'mcp-catalog',
    name: entry.name,
    description: entry.description,
    publisher: entry.publisher,
    category: entry.category,
    icon: { kind: 'bundled', key: entry.icon },
    state: server ? mcpState(server, auth) : 'available',
    error: server && server.state !== 'connected' && server.state !== 'disabled' ? server.error : null,
    mcp: {
      name: server?.name ?? entry.id,
      url: server?.url ?? entry.url,
      auth,
      toolCount: server?.tools.length ?? 0,
      tools: server?.tools.map((tool) => tool.name) ?? [],
      ...authFields(entry.auth, entry.hint ?? null),
    },
    keywords: [entry.id, entry.name, entry.publisher],
  }
}

function customItem(server: MergeServer): ConnectorDTO {
  const auth: ConnectorAuthKind = server.headerKeys.some((header) => header.toLowerCase() === 'authorization')
    ? 'token'
    : server.oauth
      ? 'oauth'
      : 'none'
  let publisher: string | null = null
  if (server.url) {
    try {
      publisher = new URL(server.url).host
    } catch {
      publisher = null
    }
  }
  return {
    id: `server:${server.name}`,
    kind: 'mcp-custom',
    name: server.name,
    description: server.description,
    publisher,
    category: null,
    icon: null,
    state: mcpState(server, auth),
    error: server.state === 'connected' || server.state === 'disabled' ? null : server.error,
    mcp: {
      name: server.name,
      url: server.url,
      auth,
      toolCount: server.tools.length,
      tools: server.tools.map((tool) => tool.name),
      hint: null,
    },
    keywords: server.tools.map((tool) => tool.name),
  }
}

function featuredItem(plugin: FeaturedPlugin): ConnectorDTO {
  return {
    id: `plugin:${plugin.id}`,
    kind: 'plugin-featured',
    name: plugin.name,
    description: plugin.description,
    publisher: plugin.publisher,
    category: plugin.category,
    icon: plugin.icon ? { kind: 'bundled', key: plugin.icon } : null,
    state: 'available',
    error: null,
    plugin: { name: plugin.id, source: plugin.source, hasHooks: false, pendingApproval: false },
    keywords: [plugin.id, plugin.source],
  }
}

function installedItem(plugin: MergePlugin, featured: FeaturedPlugin | null): ConnectorDTO {
  const state: ConnectorState = plugin.pendingApproval
    ? 'pending-approval'
    : !plugin.enabled
      ? 'disabled'
      : plugin.ok
        ? 'connected'
        : 'failed'
  return {
    id: `plugin:${plugin.name}`,
    kind: 'plugin-installed',
    name: plugin.displayName || plugin.name,
    description: plugin.description,
    publisher: plugin.publisher,
    category: featured?.category ?? null,
    icon: plugin.hasIcon
      ? { kind: 'plugin', name: plugin.name }
      : featured?.icon
        ? { kind: 'bundled', key: featured.icon }
        : null,
    state,
    error: state === 'failed' ? plugin.error : null,
    plugin: {
      name: plugin.name,
      source: plugin.source,
      hasHooks: plugin.hasHooks,
      pendingApproval: plugin.pendingApproval,
      servers: plugin.servers ?? [],
    },
    keywords: plugin.skillNames,
  }
}
