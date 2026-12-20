import { expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import { act, renderHook } from '@testing-library/react'
import { setTerminal } from '@/api/endpoints'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Connector, Terminal } from '@/types'
import {
  appsPageTitle,
  appsPathForServer,
  filterConnectors,
  groupConnectors,
  nextServerName,
  resetAppsCache,
  urlWithKey,
  useApps,
} from './apps-data'

function item(patch: Partial<Connector> & Pick<Connector, 'id' | 'kind' | 'name'>): Connector {
  return {
    description: null,
    publisher: null,
    category: null,
    icon: null,
    state: 'available',
    error: null,
    keywords: [],
    ...patch,
  }
}

const notion = item({
  id: 'mcp:notion',
  kind: 'mcp-catalog',
  name: 'Notion',
  description: 'Pages and databases.',
  category: 'productivity',
  state: 'connected',
  keywords: ['search'],
})
const github = item({
  id: 'mcp:github',
  kind: 'mcp-catalog',
  name: 'GitHub',
  category: 'developer',
  state: 'needs-auth',
})
const plugin = item({
  id: 'plugin:demo',
  kind: 'plugin-installed',
  name: 'demo',
  state: 'connected',
  keywords: ['ship-it'],
})
const mine = item({ id: 'server:mine', kind: 'mcp-custom', name: 'mine', state: 'connected' })

test('a search matches a skill name and ignores the category chip', () => {
  const items = [notion, github, plugin, mine]
  expect(filterConnectors(items, { query: 'ship', category: 'developer' }).map((row) => row.id)).toEqual([
    'plugin:demo',
  ])
})

test('a category keeps installed plugins and your own servers, and Connected keeps only connected rows', () => {
  const items = [notion, github, plugin, mine]
  expect(filterConnectors(items, { query: '', category: 'productivity' }).map((row) => row.id)).toEqual([
    'mcp:notion',
    'plugin:demo',
    'server:mine',
  ])
  const connected = filterConnectors(items, { query: '', category: 'connected' })
  expect(connected.every((row) => row.state === 'connected')).toBe(true)
  expect(groupConnectors(connected)).toMatchObject({
    recommended: [{ id: 'mcp:notion' }],
    installed: [{ id: 'plugin:demo' }],
    servers: [{ id: 'server:mine' }],
  })
})

test('a second copy of a server gets a number, and a key goes on the catalog URL', () => {
  expect(nextServerName('exa', ['exa'])).toBe('exa-2')
  expect(nextServerName('exa', ['exa', 'exa-2'])).toBe('exa-3')
  expect(urlWithKey('https://mcp.exa.ai/mcp', 'exaApiKey', 'secret')).toBe('https://mcp.exa.ai/mcp?exaApiKey=secret')
})

test('a link names its page: a sign-in, a token or a key, an app by its catalog name', () => {
  const exa = item({ id: 'mcp:exa', kind: 'mcp-catalog', name: 'Exa', mcp: mcp('exa', 'key') })
  const notionServer = { ...notion, mcp: mcp('notion', 'oauth') }
  expect(appsPageTitle('sign-in/notion', [notionServer])).toBe('Sign In to Notion')
  expect(appsPageTitle('sign-in/unknown', [])).toBe('Sign In to unknown')
  expect(appsPageTitle('token/exa', [exa])).toBe('Add Key')
  expect(appsPageTitle('token/github', [])).toBe('Add Token')
  expect(appsPageTitle('notion', [notionServer])).toBe('Notion')
  expect(appsPageTitle('add', [])).toBe('Add Plugin')
  expect(appsPageTitle('', [])).toBeUndefined()
})

test('Connect from the composer opens your server in Apps, on its sign-in when it needs one', () => {
  const server = { name: 'notion', scope: 'user' as const, pluginName: null, oauth: true, state: 'needs-auth' as const }
  expect(appsPathForServer(server)).toBe('/settings/apps/sign-in/notion')
  expect(appsPathForServer({ ...server, state: 'failed' })).toBe('/settings/apps/notion')
  expect(appsPathForServer({ ...server, oauth: false })).toBe('/settings/apps/notion')
  // Apps holds your own servers only: a project's, or one a plugin brings, still opens Plugins.
  expect(appsPathForServer({ ...server, scope: 'project' })).toBe('/plugins/mcps')
  expect(appsPathForServer({ ...server, pluginName: 'demo' })).toBe('/plugins/mcps')
})

function mcp(name: string, auth: 'none' | 'oauth' | 'token' | 'key'): NonNullable<Connector['mcp']> {
  return { name, url: `https://${name}.example/mcp`, auth, toolCount: 0, tools: [] }
}

test('on a hub, the apps list waits for a host, and a host shows its own list rather than the last one', async () => {
  const asked: string[] = []
  const realFetch = globalThis.fetch
  globalThis.fetch = (async (input: string | URL | Request) => {
    const path = String(input)
    asked.push(path)
    const host = /\/api\/terminals\/([^/]+)\//.exec(path)?.[1] ?? 'none'
    return new Response(
      JSON.stringify({
        items: [item({ id: `server:${host}`, kind: 'mcp-custom', name: host, state: 'connected' })],
        connectedCount: 1,
        categories: [],
        errors: [],
      }),
      { headers: { 'content-type': 'application/json' } },
    )
  }) as typeof fetch
  resetAppsCache()
  const terminal = (id: string) => ({ id, label: id, online: true }) as unknown as Terminal
  let value = { hub: true, current: null as Terminal | null } as TerminalContextValue
  const wrapper = ({ children }: { children: ReactNode }) => (
    <TerminalContext.Provider value={value}>{children}</TerminalContext.Provider>
  )
  try {
    const { result, rerender } = renderHook(() => useApps(), { wrapper })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    // The hub's host list: nobody to ask, so no request (it would 404 on the hub).
    expect(asked).toEqual([])
    expect(result.current.loaded).toBe(false)

    setTerminal('host-a')
    value = { hub: true, current: terminal('host-a') } as TerminalContextValue
    rerender()
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(asked).toEqual(['/api/terminals/host-a/connectors'])
    expect(result.current.items.map((row) => row.name)).toEqual(['host-a'])

    setTerminal('host-b')
    value = { hub: true, current: terminal('host-b') } as TerminalContextValue
    rerender()
    // Until host-b answers, nothing of host-a's shows.
    expect(result.current.items).toEqual([])
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(result.current.items.map((row) => row.name)).toEqual(['host-b'])
  } finally {
    globalThis.fetch = realFetch
    setTerminal(null)
    resetAppsCache()
  }
})
