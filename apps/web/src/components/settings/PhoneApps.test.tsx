import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { setAdminConfirmer } from '@/api/client'
import { setTerminal } from '@/api/endpoints'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { EventsContext, type EventsContextValue } from '@/state/events-context'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Connector, ConnectorList, Me } from '@/types'
import { useSettingsSheet } from '@/state/settings-sheet'
import { resetAppsCache } from './apps-data'
import { PhoneSettingsSheet } from './PhoneSettings'

const me = {
  user: { id: 'user-1', email: 'owner@example.com', role: 'owner', createdAt: 1 },
  session: {
    id: 's',
    userId: 'user-1',
    label: 'Phone',
    userAgent: 'test',
    createdAt: 1,
    expiresAt: 2,
    lastSeenAt: null,
  },
  device: { id: 'd', label: 'Phone', pairedAt: 1, lastSeenAt: null },
  version: '0.9.1',
  local: true,
  mode: 'standalone',
} as Me

const auth = { status: 'ready', me, registrationOpen: false, hubMode: false } as unknown as AuthContextValue
const terminals = {
  hub: false,
  terminals: [],
  current: null,
  requestedId: null,
  profile: null,
  select: () => {},
  refresh: async () => {},
  subscribeHub: () => () => {},
} as unknown as TerminalContextValue
const events = { subscribe: () => () => {} } as EventsContextValue

function connector(patch: Partial<Connector> & Pick<Connector, 'id' | 'kind' | 'name'>): Connector {
  return {
    description: 'Does a thing.',
    publisher: 'Acme · acme.example',
    category: 'docs',
    icon: null,
    state: 'available',
    error: null,
    keywords: [],
    ...patch,
  }
}

const context7 = connector({
  id: 'mcp:context7',
  kind: 'mcp-catalog',
  name: 'Context7',
  category: 'docs',
  mcp: { name: 'context7', url: 'https://mcp.context7.com/mcp', auth: 'none', toolCount: 0, tools: [] },
})
const notion = connector({
  id: 'mcp:notion',
  kind: 'mcp-catalog',
  name: 'Notion',
  category: 'productivity',
  state: 'needs-auth',
  mcp: { name: 'notion', url: 'https://mcp.notion.com/mcp', auth: 'oauth', toolCount: 2, tools: ['search', 'fetch'] },
})
const exa = connector({
  id: 'mcp:exa',
  kind: 'mcp-catalog',
  name: 'Exa',
  category: 'docs',
  mcp: {
    name: 'exa',
    url: 'https://mcp.exa.ai/mcp',
    auth: 'key',
    toolCount: 0,
    tools: [],
    keyParam: 'exaApiKey',
    hint: 'Paste an Exa key.',
  },
})
const plugin = connector({
  id: 'plugin:demo',
  kind: 'plugin-installed',
  name: 'demo',
  state: 'connected',
  keywords: ['ship-it'],
  plugin: { name: 'demo', hasHooks: true, pendingApproval: false },
})

let list: ConnectorList = {
  items: [context7, notion, exa, plugin],
  connectedCount: 1,
  categories: [
    { id: 'docs', label: 'Docs & Search' },
    { id: 'productivity', label: 'Productivity' },
  ],
  errors: [],
}
const calls: { method: string; path: string; body: unknown }[] = []
/** What the host says about the sign-in's redirect: `callback` behind a hub, `paste` (or nothing, older hosts) otherwise. */
let signInMode: 'callback' | 'paste' | undefined

const realFetch = globalThis.fetch
const realMatchMedia = window.matchMedia

beforeEach(() => {
  calls.length = 0
  signInMode = undefined
  list = {
    items: [context7, notion, exa, plugin],
    connectedCount: 1,
    categories: [
      { id: 'docs', label: 'Docs & Search' },
      { id: 'productivity', label: 'Productivity' },
    ],
    errors: [],
  }
  window.matchMedia = ((query: string) =>
    ({
      matches: query === '(max-width: 767px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }) as unknown as MediaQueryList) as typeof matchMedia
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input)
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method: init?.method ?? 'GET', path, body })
    const bare = path.replace(/^\/api\/terminals\/[^/]+/, '/api')
    if (bare.startsWith('/api/connectors')) return json(list)
    if (bare.endsWith('/sign-in') && init?.method === 'POST') {
      return json({
        id: 'flow-1',
        authorizationUrl: 'https://notion.example/auth',
        redirectUrl:
          signInMode === 'callback'
            ? 'https://xbots.now/api/terminals/t1/plugins/mcp/oauth/callback'
            : 'http://127.0.0.1/callback',
        ...(signInMode ? { mode: signInMode } : {}),
      })
    }
    if (bare.includes('/sign-in/') && bare.endsWith('/paste')) return json({ ok: true })
    if (bare.startsWith('/api/plugins/agent/preview')) {
      return json({
        previewId: 'prev-1',
        ok: true,
        alreadyInstalled: false,
        source: { kind: 'local', path: '/tmp/demo' },
        plugin: {
          name: 'demo',
          displayName: 'Demo',
          description: 'A plugin.',
          version: '1.0.0',
          counts: { skills: 2, mcpServers: 0, hooks: 1 },
          hooks: [{ event: 'PreToolUse', command: './check.sh', args: [] }],
          mcpServers: [],
          skills: [{ name: 'ship-it', description: 'Ships.' }],
          diagnostics: [],
        },
      })
    }
    if (bare.startsWith('/api/plugins/agent/install')) return json({ plugin: { name: 'demo', displayName: 'Demo' } })
    if (bare.startsWith('/api/plugins/agent/'))
      return json({
        plugin: {
          name: 'demo',
          enabled: true,
          skills: [],
          mcpServers: [],
          hooks: [],
          diagnostics: [],
          recentFailures: [],
          counts: { skills: 0, mcpServers: 0, hooks: 0 },
        },
      })
    return json({ servers: [], errors: [] })
  }) as unknown as typeof fetch
  window.history.pushState(null, '', '/')
})

afterEach(() => {
  cleanup()
  setTerminal(null)
  resetAppsCache()
  globalThis.fetch = realFetch
  window.matchMedia = realMatchMedia
  useSettingsSheet.setState({ open: false, page: 'root', stack: [] })
  window.history.pushState(null, '', '/')
})

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

function renderSheet() {
  return render(
    <TooltipProvider>
      <AuthContext.Provider value={auth}>
        <TerminalContext.Provider value={terminals}>
          <EventsContext.Provider value={events}>
            <PhoneSettingsSheet />
          </EventsContext.Provider>
        </TerminalContext.Provider>
      </AuthContext.Provider>
    </TooltipProvider>,
  )
}

async function openApps() {
  renderSheet()
  act(() => useSettingsSheet.getState().show('root'))
  const dialog = await screen.findByRole('dialog')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  fireEvent.click(within(dialog).getByRole('button', { name: /^Apps/ }))
  return dialog
}

function popTo(depth: number) {
  act(() => {
    window.history.replaceState({ settingsSheet: depth }, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
  })
}

test('the Agent group shows Apps with how many are connected, and a search for an app finds it', async () => {
  renderSheet()
  act(() => useSettingsSheet.getState().show('root'))
  const dialog = await screen.findByRole('dialog')
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(within(dialog).getByRole('button', { name: /^Apps/ }).textContent).toContain('1 Connected')

  fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search settings' }), { target: { value: 'notion' } })
  expect(within(dialog).getByRole('button', { name: /^Apps/ })).toBeTruthy()
  expect(within(dialog).queryByRole('button', { name: /^Models/ })).toBeNull()
})

test('a category chip filters the catalog, and a search finds an installed plugin by its skill', async () => {
  const dialog = await openApps()
  expect(within(dialog).getByRole('button', { name: 'Connect Context7' })).toBeTruthy()
  expect(within(dialog).getByRole('button', { name: 'Sign In Notion' })).toBeTruthy()

  fireEvent.click(within(dialog).getByRole('button', { name: /^Productivity/ }))
  expect(within(dialog).queryByRole('button', { name: 'Connect Context7' })).toBeNull()
  expect(within(dialog).getByRole('button', { name: 'Sign In Notion' })).toBeTruthy()
  expect(within(dialog).getByRole('button', { name: 'Connected demo' })).toBeTruthy()

  fireEvent.change(within(dialog).getByRole('searchbox', { name: 'Search apps' }), { target: { value: 'ship-it' } })
  expect(within(dialog).getByRole('button', { name: 'Connected demo' })).toBeTruthy()
  expect(within(dialog).queryByRole('button', { name: 'Sign In Notion' })).toBeNull()
})

test('connecting an app that needs nothing writes a user-level server and names no project', async () => {
  const dialog = await openApps()
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Connect Context7' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  const put = calls.find((call) => call.method === 'PUT' && call.path.endsWith('/api/plugins/mcp/context7'))
  expect(put?.body).toEqual({
    scope: 'user',
    config: { url: 'https://mcp.context7.com/mcp', description: 'Does a thing.' },
  })
})

test('signing in opens the provider, pastes the address back, and returns when the stream says done', async () => {
  const opened: string[] = []
  const realOpen = window.open
  window.open = ((url: string) => {
    opened.push(url)
    return null
  }) as typeof window.open
  const sources: FakeSource[] = []
  const RealSource = globalThis.EventSource
  globalThis.EventSource = class extends FakeSource {
    constructor(url: string) {
      super(url)
      sources.push(this)
    }
  } as unknown as typeof EventSource

  try {
    const dialog = await openApps()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign In Notion' }))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByRole('dialog', { name: 'Sign In to Notion' })).toBeTruthy()
    const finish = within(dialog).getByRole('button', { name: 'Finish' })
    expect(finish.hasAttribute('disabled')).toBe(true)

    fireEvent.click(within(dialog).getByRole('button', { name: 'Open Notion' }))
    expect(opened).toEqual(['https://notion.example/auth'])

    const field = within(dialog).getByPlaceholderText('http://127.0.0.1/callback')
    fireEvent.change(field, { target: { value: 'http://127.0.0.1/callback?code=1' } })
    expect(finish.hasAttribute('disabled')).toBe(false)
    fireEvent.click(finish)
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(calls.find((call) => call.path.includes('/paste'))?.body).toEqual({
      url: 'http://127.0.0.1/callback?code=1',
    })

    act(() => sources[0]?.emit({ state: 'done' }))
    // happy-dom's history.back() neither restores the entry nor fires popstate, so do what the browser does.
    popTo(2)
    expect(useSettingsSheet.getState().page).toBe('section:apps')
    expect(within(dialog).getByText('Connected to Notion.')).toBeTruthy()
  } finally {
    window.open = realOpen
    globalThis.EventSource = RealSource
  }
})

test('a key stays gray until one is pasted, and Connect sends it on the catalog URL', async () => {
  const dialog = await openApps()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Connect Exa' }))
  expect(screen.getByRole('dialog', { name: 'Add Key' })).toBeTruthy()
  const connect = within(dialog).getByRole('button', { name: 'Connect' })
  expect(connect.hasAttribute('disabled')).toBe(true)
  fireEvent.change(within(dialog).getByPlaceholderText('Paste the key'), { target: { value: 'exa-secret' } })
  expect(connect.hasAttribute('disabled')).toBe(false)
  await act(async () => {
    fireEvent.click(connect)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  const put = calls.find((call) => call.method === 'PUT' && call.path.endsWith('/api/plugins/mcp/exa'))
  expect(put?.body).toMatchObject({ config: { url: 'https://mcp.exa.ai/mcp?exaApiKey=exa-secret' } })
})

test('installing a plugin previews it, warns about hooks, and the system Back returns to the list', async () => {
  const dialog = await openApps()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Add from Git or Folder…' }))
  expect(screen.getByRole('dialog', { name: 'Add Plugin' })).toBeTruthy()
  fireEvent.change(within(dialog).getByPlaceholderText('github:owner/repo'), { target: { value: '/tmp/demo' } })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Preview' }))
  expect(await within(dialog).findByText('Hooks run locally on this terminal')).toBeTruthy()
  expect(within(dialog).getByText('ship-it')).toBeTruthy()
  expect(window.history.state).toMatchObject({ settingsSheet: 3 })

  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Install' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(calls.find((call) => call.path.endsWith('/api/plugins/agent/install'))?.body).toEqual({ previewId: 'prev-1' })

  popTo(2)
  expect(useSettingsSheet.getState().page).toBe('section:apps')
  popTo(1)
  expect(useSettingsSheet.getState().page).toBe('root')
  popTo(0)
  expect(useSettingsSheet.getState().open).toBe(false)
})

test('submitting a form inside the sheet does not bubble out of it', async () => {
  const dialog = await openApps()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Connect Exa' }))
  const seen: Event[] = []
  dialog.addEventListener('submit', (event) => seen.push(event))
  fireEvent.change(within(dialog).getByPlaceholderText('Paste the key'), { target: { value: 'exa-secret' } })
  const form = dialog.querySelector('form') as HTMLFormElement
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }))
  expect(seen).toHaveLength(1)
  // The sheet stops the submit, so a composer the sheet was opened from never sends the draft.
  expect(seen[0]?.defaultPrevented).toBe(true)
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
})

test('when the host cannot list apps, the page shows Try Again, and signing out confirms in an action sheet', async () => {
  let failing = true
  const prevFetch = globalThis.fetch
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input)
    const bare = path.replace(/^\/api\/terminals\/[^/]+/, '/api')
    if (bare.startsWith('/api/connectors') && failing) {
      return new Response(JSON.stringify({ error: 'Host unreachable' }), { status: 502 })
    }
    return prevFetch(input, init)
  }) as unknown as typeof fetch

  list = {
    ...list,
    items: [
      connector({
        id: 'mcp:notion',
        kind: 'mcp-catalog',
        name: 'Notion',
        category: 'productivity',
        state: 'connected',
        mcp: { name: 'notion', url: 'https://mcp.notion.com/mcp', auth: 'oauth', toolCount: 1, tools: ['search'] },
      }),
    ],
  }

  const dialog = await openApps()
  expect(await within(dialog).findByText('Host unreachable')).toBeTruthy()
  failing = false
  await act(async () => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Try Again' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(within(dialog).getByRole('button', { name: 'Connected Notion' })).toBeTruthy()

  fireEvent.click(within(dialog).getByRole('button', { name: /^Notion/ }))
  expect(within(dialog).getByText('Tools')).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Sign Out' }))
  expect(screen.getByText(/Stored credentials will be removed/)).toBeTruthy()
  await act(async () => {
    const confirmButtons = screen.getAllByRole('button', { name: 'Sign Out' })
    fireEvent.click(confirmButtons[confirmButtons.length - 1]!)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(calls.some((call) => call.method === 'DELETE' && call.path.includes('/credentials'))).toBe(true)
})

test('Connect from the composer opens the sign-in page directly, titled for the app, and lands on Apps when done', async () => {
  const sources: FakeSource[] = []
  const RealSource = globalThis.EventSource
  globalThis.EventSource = class extends FakeSource {
    constructor(url: string) {
      super(url)
      sources.push(this)
    }
  } as unknown as typeof EventSource
  try {
    renderSheet()
    act(() => useSettingsSheet.getState().show('section:apps/sign-in/notion'))
    await screen.findByRole('dialog', { name: 'Sign In to Notion' })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByRole('button', { name: 'Open Notion' })).toBeTruthy()
    expect(calls.some((call) => call.method === 'POST' && call.path.endsWith('/api/plugins/mcp/notion/sign-in'))).toBe(
      true,
    )
    act(() => sources[0]?.emit({ state: 'done' }))
    expect(useSettingsSheet.getState().page).toBe('section:apps')
    expect(screen.getByText('Connected to Notion.')).toBeTruthy()
    popTo(0)
    expect(useSettingsSheet.getState().open).toBe(false)
  } finally {
    globalThis.EventSource = RealSource
  }
})

test('installing from another device asks for the terminal code, then installs with it', async () => {
  const prevFetch = globalThis.fetch
  const sentCodes: (string | null)[] = []
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input)
    if (path.endsWith('/api/plugins/agent/install')) {
      const code = new Headers(init?.headers).get('x-agent-desk-admin-code')
      sentCodes.push(code)
      if (!code) {
        return new Response(
          JSON.stringify({
            error: 'Confirm this on the terminal.',
            challenge: {
              id: 'ch-1',
              operation: 'install Agent Plugin demo (runs hooks)',
              expiresAt: Date.now() + 60_000,
            },
          }),
          { status: 403, headers: { 'content-type': 'application/json' } },
        )
      }
    }
    return prevFetch(input, init)
  }) as unknown as typeof fetch
  const asked: string[] = []
  setAdminConfirmer({
    ask: async (challenge) => {
      asked.push(challenge.operation)
      return '123456'
    },
    done: () => {},
  })
  try {
    const dialog = await openApps()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add from Git or Folder…' }))
    fireEvent.change(within(dialog).getByPlaceholderText('github:owner/repo'), { target: { value: '/tmp/demo' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Preview' }))
    expect(await within(dialog).findByText('Hooks run locally on this terminal')).toBeTruthy()
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Install' }))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(asked).toEqual(['install Agent Plugin demo (runs hooks)'])
    expect(sentCodes).toEqual([null, '123456'])
    expect(within(dialog).queryByText(/Not confirmed/)).toBeNull()
  } finally {
    setAdminConfirmer(null)
  }
})

test('an installed plugin shows what it brings: its MCP server with tools, its skills, its hooks', async () => {
  const skills = Array.from({ length: 7 }, (_, index) => ({
    name: `skill-${index + 1}`,
    description: `Does step ${index + 1}.`,
    path: `/p/skills/skill-${index + 1}/SKILL.md`,
    enabled: index !== 2,
  }))
  list = {
    ...list,
    items: [
      connector({
        id: 'plugin:cloudflare',
        kind: 'plugin-installed',
        name: 'Cloudflare',
        state: 'connected',
        plugin: {
          name: 'cloudflare',
          hasHooks: true,
          pendingApproval: false,
          servers: [{ name: 'cloudflare-api', state: 'connected', error: null, tools: ['deploy', 'list_zones'] }],
        },
      }),
    ],
  }
  const prevFetch = globalThis.fetch
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const bare = String(input).replace(/^\/api\/terminals\/[^/]+/, '/api')
    if (bare === '/api/plugins/agent/cloudflare') {
      return json({
        plugin: {
          name: 'cloudflare',
          displayName: 'Cloudflare',
          version: '1.2.0',
          description: 'Build and deploy on Cloudflare.',
          enabled: true,
          ok: true,
          pendingApproval: false,
          hasIcon: false,
          counts: { skills: 7, mcpServers: 1, hooks: 1 },
          diagnosticCount: 0,
          failureCount: 0,
          source: { kind: 'local', path: '/p' },
          installedAt: 1,
          author: { name: 'Cloudflare' },
          homepage: null,
          repository: 'https://github.com/cloudflare/skills',
          license: 'Apache-2.0',
          privacyPolicyUrl: null,
          termsOfServiceUrl: null,
          skills,
          mcpServers: [
            { name: 'api', transport: 'http', url: 'https://mcp.cloudflare.com/mcp', envKeys: [], headerKeys: [] },
          ],
          hooks: [{ event: 'PreToolUse', command: './check.sh', args: ['--fast'], failClosed: false }],
          diagnostics: [],
          recentFailures: [],
        },
      })
    }
    return prevFetch(input, init)
  }) as unknown as typeof fetch

  const dialog = await openApps()
  fireEvent.click(within(dialog).getByRole('button', { name: /^Cloudflare/ }))
  // The page's own heading, under the sheet's title of the same name.
  expect(await within(dialog).findByText('v1.2.0 · Cloudflare')).toBeTruthy()
  expect(within(dialog).getAllByRole('heading', { name: 'Cloudflare' })).toHaveLength(2)
  expect(within(dialog).getByText('1 MCP server · 7 skills · 1 hook')).toBeTruthy()

  // The server, as the probe found it: its state, then its tools behind a disclosure.
  expect(within(dialog).getByText('https://mcp.cloudflare.com/mcp')).toBeTruthy()
  expect(within(dialog).getByText('Connected')).toBeTruthy()
  const tools = within(dialog).getByRole('button', { name: /^Tools/ })
  expect(tools.getAttribute('aria-expanded')).toBe('false')
  expect(within(dialog).queryByText('list_zones')).toBeNull()
  fireEvent.click(tools)
  expect(within(dialog).getByText('list_zones')).toBeTruthy()

  // Five skills, then the rest on request; each can be turned off on its own.
  expect(within(dialog).getByText('Skills · 7')).toBeTruthy()
  expect(within(dialog).getByRole('switch', { name: 'skill-3' }).getAttribute('aria-checked')).toBe('false')
  expect(within(dialog).queryByRole('switch', { name: 'skill-7' })).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: 'Show All 7 Skills' }))
  expect(within(dialog).getByRole('switch', { name: 'skill-7' })).toBeTruthy()

  // A hook says what it runs.
  expect(within(dialog).getByText('PreToolUse')).toBeTruthy()
  expect(within(dialog).getByText('./check.sh --fast')).toBeTruthy()
  expect(within(dialog).getByRole('button', { name: 'Uninstall' })).toBeTruthy()
})

test('a catalog server shows its account and its tools, and one not added yet says what Connect does', async () => {
  list = {
    ...list,
    items: [{ ...notion, state: 'connected' }, context7],
  }
  const dialog = await openApps()
  fireEvent.click(within(dialog).getByRole('button', { name: /^Notion/ }))
  expect(within(dialog).getAllByRole('heading', { name: 'Notion' })).toHaveLength(2)
  expect(within(dialog).getByText('Signed In')).toBeTruthy()
  expect(within(dialog).getByText('MCP Server')).toBeTruthy()
  fireEvent.click(within(dialog).getByRole('button', { name: /^Tools/ }))
  expect(within(dialog).getByText('fetch')).toBeTruthy()

  popTo(2)
  fireEvent.click(within(dialog).getByRole('button', { name: /^Context7/ }))
  expect(within(dialog).getByText('Adds the server. It needs no account.')).toBeTruthy()
  expect(within(dialog).queryByText('MCP Server')).toBeNull()
})

test('behind a hub, signing in has nothing to paste: open the provider, approve, and it comes back by itself', async () => {
  signInMode = 'callback'
  const opened: string[] = []
  const realOpen = window.open
  window.open = ((url: string) => {
    opened.push(url)
    return null
  }) as typeof window.open
  const sources: FakeSource[] = []
  const RealSource = globalThis.EventSource
  globalThis.EventSource = class extends FakeSource {
    constructor(url: string) {
      super(url)
      sources.push(this)
    }
  } as unknown as typeof EventSource

  try {
    const dialog = await openApps()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign In Notion' }))
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    expect(screen.getByRole('dialog', { name: 'Sign In to Notion' })).toBeTruthy()
    // No paste field and no Finish: the provider's redirect finishes it through the hub.
    expect(within(dialog).queryByRole('button', { name: 'Finish' })).toBeNull()
    expect(within(dialog).queryByRole('textbox')).toBeNull()
    expect(within(dialog).getByText('Waiting for Notion…')).toBeTruthy()

    fireEvent.click(within(dialog).getByRole('button', { name: 'Open Notion' }))
    expect(opened).toEqual(['https://notion.example/auth'])
    expect(calls.some((call) => call.path.includes('/paste'))).toBe(false)

    act(() => sources[0]?.emit({ state: 'done' }))
    popTo(2)
    expect(useSettingsSheet.getState().page).toBe('section:apps')
    expect(within(dialog).getByText('Connected to Notion.')).toBeTruthy()
  } finally {
    window.open = realOpen
    globalThis.EventSource = RealSource
  }
})

/** The EventSource the sign-in listens to, with a way for the test to push a status. */
class FakeSource {
  url: string
  private listeners = new Map<string, (event: MessageEvent) => void>()
  constructor(url: string) {
    this.url = url
  }
  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.set(type, listener)
  }
  close() {}
  emit(data: unknown) {
    this.listeners.get('status')?.(new MessageEvent('status', { data: JSON.stringify(data) }))
  }
}
