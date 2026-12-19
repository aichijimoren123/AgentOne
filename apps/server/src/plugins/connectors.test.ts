import { expect, test } from 'bun:test'
import type { InstalledPluginRecord } from '../agent-plugins/registry.ts'
import type { FeaturedPlugin } from '../agent-plugins/featured.ts'
import { MCP_CATALOG } from './mcp-catalog.ts'
import {
  canonicalMcpUrl,
  mergeConnectors,
  mergePluginFromRecord,
  pluginServers,
  serversForConnectors,
  type MergePlugin,
  type MergeServer,
} from './connectors.ts'

function server(patch: Partial<MergeServer> & Pick<MergeServer, 'name'>): MergeServer {
  return {
    url: null,
    enabled: true,
    state: 'connected',
    error: null,
    oauth: false,
    signedIn: false,
    tools: [],
    description: null,
    headerKeys: [],
    ...patch,
  }
}

const demo: FeaturedPlugin = {
  id: 'demo',
  name: 'Demo',
  description: 'A checked plugin.',
  category: 'developer',
  publisher: 'github:acme/demo',
  source: 'github:acme/demo',
}

function plugin(patch: Partial<MergePlugin> & Pick<MergePlugin, 'name'>): MergePlugin {
  return {
    enabled: true,
    pendingApproval: false,
    ok: true,
    description: null,
    publisher: null,
    hasHooks: false,
    skillNames: [],
    error: null,
    hasIcon: false,
    ...patch,
  }
}

test('a catalog server matches by URL, ignoring a trailing slash, a query and a renamed entry', () => {
  expect(canonicalMcpUrl('https://mcp.notion.com/mcp/')).toBe(canonicalMcpUrl('https://mcp.notion.com/mcp'))
  expect(canonicalMcpUrl('https://MCP.exa.ai/mcp?exaApiKey=secret')).toBe('https://mcp.exa.ai/mcp')

  const notion = MCP_CATALOG.find((entry) => entry.id === 'notion')!
  const exa = MCP_CATALOG.find((entry) => entry.id === 'exa')!
  const merged = mergeConnectors({
    servers: [
      server({
        name: 'my-notion',
        url: `${notion.url}/`,
        oauth: true,
        signedIn: true,
        tools: [{ name: 'search' }],
      }),
      server({
        name: 'exa',
        url: `${exa.url}?exaApiKey=secret`,
        state: 'connected',
        tools: [{ name: 'web_search' }],
      }),
    ],
  })

  const notionRow = merged.items.find((item) => item.id === 'mcp:notion')!
  expect(notionRow.state).toBe('connected')
  expect(notionRow.mcp?.name).toBe('my-notion')
  expect(notionRow.mcp?.toolCount).toBe(1)
  expect(notionRow.mcp?.tools).toEqual(['search'])
  expect(merged.items.some((item) => item.id === 'server:my-notion')).toBe(false)

  const exaRow = merged.items.find((item) => item.id === 'mcp:exa')!
  expect(exaRow.state).toBe('connected')
  expect(exaRow.mcp?.auth).toBe('key')
  expect(exaRow.mcp?.keyParam).toBe('exaApiKey')
  expect(merged.items.some((item) => item.id === 'server:exa')).toBe(false)
})

test('oauth without a stored sign-in needs auth, and a failed or disabled server says so', () => {
  const linear = MCP_CATALOG.find((entry) => entry.id === 'linear')!
  const merged = mergeConnectors({
    servers: [
      server({ name: 'linear', url: linear.url, oauth: true, signedIn: false, state: 'connected' }),
      server({ name: 'notes', url: 'https://notes.example/mcp', state: 'failed', error: 'refused' }),
      server({ name: 'off', url: 'https://off.example/mcp', enabled: false, state: 'disabled' }),
      server({ name: 'soon', url: 'https://soon.example/mcp', state: 'unknown' }),
    ],
  })
  expect(merged.items.find((item) => item.id === 'mcp:linear')?.state).toBe('needs-auth')
  expect(merged.items.find((item) => item.id === 'server:notes')).toMatchObject({ state: 'failed', error: 'refused' })
  expect(merged.items.find((item) => item.id === 'server:off')?.state).toBe('disabled')
  expect(merged.items.find((item) => item.id === 'server:soon')?.state).toBe('checking')
})

test('connected counts connected rows only, and categories are the ones something is in', () => {
  const context7 = MCP_CATALOG.find((entry) => entry.id === 'context7')!
  const merged = mergeConnectors({
    catalog: [context7],
    servers: [server({ name: 'context7', url: context7.url, state: 'connected' })],
    plugins: [plugin({ name: 'demo', pendingApproval: true, description: 'Installed.' })],
    featured: [demo],
  })
  expect(merged.connectedCount).toBe(1)
  expect(merged.items.find((item) => item.id === 'plugin:demo')?.state).toBe('pending-approval')
  expect(merged.items.some((item) => item.kind === 'plugin-featured')).toBe(false)
  expect(merged.items.find((item) => item.id === 'plugin:demo')?.category).toBe('developer')
  expect(merged.categories.map((category) => category.id)).toEqual(['developer', 'docs'])
})

test('a plugin MCP server is not its own row, and a featured plugin that is not installed is', () => {
  const kept = serversForConnectors([
    {
      ...server({ name: 'from-plugin', url: 'https://plugin.example/mcp' }),
      scope: 'user' as const,
      pluginName: 'demo',
    },
    { ...server({ name: 'mine', url: 'https://mine.example/mcp' }), scope: 'user' as const, pluginName: null },
    { ...server({ name: 'proj', url: 'https://proj.example/mcp' }), scope: 'project' as const },
  ])
  expect(kept.map((item) => item.name)).toEqual(['mine'])

  const merged = mergeConnectors({ catalog: [], servers: kept, featured: [demo], plugins: [] })
  expect(merged.items.map((item) => item.kind)).toEqual(['plugin-featured', 'mcp-custom'])
  expect(merged.items[0]?.plugin?.source).toBe('github:acme/demo')
})

test('an installed plugin is searchable by its skill names and says when it runs hooks', () => {
  const merged = mergeConnectors({
    catalog: [],
    servers: [],
    plugins: [
      plugin({
        name: 'tools',
        description: 'Tools.',
        hasHooks: true,
        hasIcon: true,
        skillNames: ['ship-it'],
        publisher: 'Ada',
      }),
      plugin({ name: 'broken', ok: false, error: 'plugin.json is missing', enabled: true }),
      plugin({ name: 'paused', enabled: false }),
    ],
  })
  const tools = merged.items.find((item) => item.id === 'plugin:tools')!
  expect(tools.keywords).toEqual(['ship-it'])
  expect(tools.plugin?.hasHooks).toBe(true)
  expect(tools.icon).toEqual({ kind: 'plugin', name: 'tools' })
  expect(tools.state).toBe('connected')
  expect(merged.items.find((item) => item.id === 'plugin:broken')).toMatchObject({
    state: 'failed',
    error: 'plugin.json is missing',
  })
  expect(merged.items.find((item) => item.id === 'plugin:paused')?.state).toBe('disabled')
  expect(merged.items.map((item) => item.name)).toEqual(['broken', 'paused', 'tools'])
})

test('a git source on GitHub reads as github:owner/repo', () => {
  const record = {
    name: 'demo',
    pendingApproval: false,
    currentHash: 'abc',
    entry: {
      path: '/plugins/demo',
      enabled: true,
      source: {
        kind: 'git',
        url: 'https://github.com/acme/demo.git',
        subdir: 'plugins/demo',
        ref: 'v1',
        commit: 'abc',
      },
    },
    plugin: {
      ok: true,
      manifest: { name: 'demo', description: 'Hi', author: { name: 'Ada' } },
      skills: [],
      hooks: [],
      icon: null,
      diagnostics: [],
      mcpServers: [],
    },
  } as unknown as InstalledPluginRecord
  expect(mergePluginFromRecord(record)).toMatchObject({
    publisher: 'Ada',
    source: 'github:acme/demo/plugins/demo#v1',
    ok: true,
  })
})

test('an installed plugin lists its MCP servers with their tools, and reads by its display name', () => {
  const listed = [
    {
      ...server({ name: 'cloudflare__api', tools: [{ name: 'deploy' }, { name: 'list_zones' }] }),
      pluginName: 'cloudflare',
    },
    { ...server({ name: 'cloudflare__docs', state: 'needs-auth', error: 'Sign in first.' }), pluginName: 'cloudflare' },
    { ...server({ name: 'other', tools: [{ name: 'x' }] }), pluginName: 'other-plugin' },
    { ...server({ name: 'mine' }), pluginName: null },
  ]
  const servers = pluginServers(listed, 'cloudflare')
  expect(servers).toEqual([
    { name: 'cloudflare__api', state: 'connected', error: null, tools: ['deploy', 'list_zones'] },
    { name: 'cloudflare__docs', state: 'needs-auth', error: 'Sign in first.', tools: [] },
  ])

  const merged = mergeConnectors({
    catalog: [],
    servers: [],
    plugins: [plugin({ name: 'cloudflare', displayName: 'Cloudflare', servers }), plugin({ name: 'plain' })],
  })
  const cloudflare = merged.items.find((item) => item.id === 'plugin:cloudflare')!
  expect(cloudflare.name).toBe('Cloudflare')
  expect(cloudflare.plugin?.servers).toEqual(servers)
  // Without a display name the package name stands, and a plugin with no servers lists none.
  expect(merged.items.find((item) => item.id === 'plugin:plain')).toMatchObject({
    name: 'plain',
    plugin: { servers: [] },
  })
})
