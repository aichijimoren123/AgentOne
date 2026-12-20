import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { EventsContext, type EventsContextValue } from '@/state/events-context'
import type { Connector, ConnectorList } from '@/types'
import { AppsSection } from './AppsSection'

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

const list: ConnectorList = {
  items: [
    connector({
      id: 'mcp:context7',
      kind: 'mcp-catalog',
      name: 'Context7',
      category: 'docs',
      mcp: { name: 'context7', url: 'https://mcp.context7.com/mcp', auth: 'none', toolCount: 0, tools: [] },
    }),
    connector({
      id: 'mcp:notion',
      kind: 'mcp-catalog',
      name: 'Notion',
      category: 'productivity',
      state: 'needs-auth',
      mcp: { name: 'notion', url: 'https://mcp.notion.com/mcp', auth: 'oauth', toolCount: 1, tools: ['search'] },
    }),
  ],
  connectedCount: 0,
  categories: [
    { id: 'docs', label: 'Docs & Search' },
    { id: 'productivity', label: 'Productivity' },
  ],
  errors: [],
}

const calls: { method: string; path: string; body: unknown }[] = []
const realFetch = globalThis.fetch
/** `callback`: the host is behind a hub and the provider's redirect finishes the sign-in. */
let signInMode: 'callback' | undefined

beforeEach(() => {
  calls.length = 0
  signInMode = undefined
  globalThis.fetch = mock(async (input: string | URL | Request, init?: RequestInit) => {
    const path = String(input)
    const body = init?.body ? JSON.parse(String(init.body)) : null
    calls.push({ method: init?.method ?? 'GET', path, body })
    if (path.startsWith('/api/connectors')) return json(list)
    if (path.endsWith('/sign-in') && init?.method === 'POST') {
      return json({
        id: 'flow-1',
        authorizationUrl: 'https://notion.example/auth',
        redirectUrl: 'http://127.0.0.1/callback',
        ...(signInMode ? { mode: signInMode } : {}),
      })
    }
    return json({ servers: [], errors: [] })
  }) as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
  globalThis.fetch = realFetch
})

function json(body: unknown) {
  return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
}

const events = { subscribe: () => () => {} } as EventsContextValue

function renderSection() {
  return render(
    <TooltipProvider>
      <EventsContext.Provider value={events}>
        <AppsSection />
      </EventsContext.Provider>
    </TooltipProvider>,
  )
}

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

test('the list filters by category, and Connect writes a user-level server', async () => {
  renderSection()
  await settle()
  expect(screen.getByRole('button', { name: 'Connect Context7' })).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Productivity' }))
  expect(screen.queryByRole('button', { name: 'Connect Context7' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Sign In Notion' })).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'All' }))
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Connect Context7' }))
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  const put = calls.find((call) => call.method === 'PUT')
  expect(put?.path).toBe('/api/plugins/mcp/context7')
  expect(put?.body).toMatchObject({ scope: 'user', config: { url: 'https://mcp.context7.com/mcp' } })
})

test('signing in to one that needs it opens the sign-in dialog', async () => {
  const opened: string[] = []
  const realOpen = window.open
  window.open = ((url: string) => {
    opened.push(url)
    return null
  }) as typeof window.open
  const RealSource = globalThis.EventSource
  globalThis.EventSource = class {
    addEventListener() {}
    close() {}
  } as unknown as typeof EventSource
  try {
    renderSection()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Sign In Notion' }))
    await settle()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByRole('heading', { name: 'Notion' })).toBeTruthy()
    expect(within(dialog).getByRole('button', { name: 'Sign In' })).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign In' }))
    await settle()
    expect(screen.getByRole('heading', { name: 'Sign in to notion' })).toBeTruthy()
    expect(opened).toEqual(['https://notion.example/auth'])
  } finally {
    window.open = realOpen
    globalThis.EventSource = RealSource
  }
})

test('behind a hub, the sign-in dialog only waits: no address to paste', async () => {
  signInMode = 'callback'
  const realOpen = window.open
  window.open = (() => null) as typeof window.open
  const RealSource = globalThis.EventSource
  globalThis.EventSource = class {
    addEventListener() {}
    close() {}
  } as unknown as typeof EventSource
  try {
    renderSection()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Sign In Notion' }))
    await settle()
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Sign In' }))
    await settle()
    const dialog = screen.getByRole('dialog')
    expect(within(dialog).getByText(/Waiting for you to approve/)).toBeTruthy()
    expect(within(dialog).queryByLabelText('The address it lands on')).toBeNull()
    expect(within(dialog).queryByRole('button', { name: 'Finish sign-in' })).toBeNull()
    expect(within(dialog).getByRole('button', { name: 'Open the sign-in page again' })).toBeTruthy()
  } finally {
    window.open = realOpen
    globalThis.EventSource = RealSource
  }
})

test('Add from Git or Folder opens the plugin installer dialog', async () => {
  renderSection()
  await settle()
  fireEvent.click(screen.getByRole('button', { name: 'Add from Git or Folder…' }))
  expect(screen.getByRole('heading', { name: 'Install Agent Plugin' })).toBeTruthy()
})

test('a link to an app that needs signing in opens its sign-in dialog at once', async () => {
  const realOpen = window.open
  window.open = (() => null) as typeof window.open
  const RealSource = globalThis.EventSource
  globalThis.EventSource = class {
    addEventListener() {}
    close() {}
  } as unknown as typeof EventSource
  try {
    render(
      <TooltipProvider>
        <EventsContext.Provider value={events}>
          <AppsSection subpath="sign-in/notion" />
        </EventsContext.Provider>
      </TooltipProvider>,
    )
    await settle()
    await settle()
    expect(screen.getByRole('heading', { name: 'Sign in to notion' })).toBeTruthy()
    expect(calls.some((call) => call.method === 'POST' && call.path.endsWith('/api/plugins/mcp/notion/sign-in'))).toBe(
      true,
    )
  } finally {
    window.open = realOpen
    globalThis.EventSource = RealSource
  }
})

test('Connect on an app that takes a key opens the key form at once, and sends it on the catalog URL', async () => {
  const exa = connector({
    id: 'mcp:exa',
    kind: 'mcp-catalog',
    name: 'Exa',
    category: 'docs',
    mcp: { name: 'exa', url: 'https://mcp.exa.ai/mcp', auth: 'key', toolCount: 0, tools: [], keyParam: 'exaApiKey' },
  })
  list.items.push(exa)
  try {
    renderSection()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: 'Connect Exa' }))
    await settle()
    expect(screen.getByRole('heading', { name: 'Add Key' })).toBeTruthy()
    fireEvent.change(screen.getByLabelText('API key'), { target: { value: 'exa-secret' } })
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
      await new Promise((resolve) => setTimeout(resolve, 0))
    })
    const put = calls.find((call) => call.method === 'PUT')
    expect(put?.path).toBe('/api/plugins/mcp/exa')
    expect(put?.body).toMatchObject({ scope: 'user', config: { url: 'https://mcp.exa.ai/mcp?exaApiKey=exa-secret' } })
  } finally {
    list.items.pop()
  }
})

test('a new link while Apps is showing opens the app it names', async () => {
  const view = renderSection()
  await settle()
  expect(screen.queryByRole('dialog')).toBeNull()
  view.rerender(
    <TooltipProvider>
      <EventsContext.Provider value={events}>
        <AppsSection subpath="context7" />
      </EventsContext.Provider>
    </TooltipProvider>,
  )
  await settle()
  expect(within(screen.getByRole('dialog')).getByRole('heading', { name: 'Context7' })).toBeTruthy()
})
