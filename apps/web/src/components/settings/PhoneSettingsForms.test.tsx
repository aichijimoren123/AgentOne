import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext } from '@/state/events-context'
import { useSettingsSheet } from '@/state/settings-sheet'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { AuthSessionListItem, Me, ModelOption, Provider } from '@/types'
import { PhoneSettingsSheet } from './PhoneSettings'

/*
 * Models and Account on a phone (DESIGN.md → Phone → Forms): one thing per page inside the Settings sheet, the
 * collections and forms on pages of their own, Save in the title bar, destructive rows confirmed in an action sheet.
 */

const me = {
  user: { id: 'user-1', email: 'owner@example.com', role: 'owner', createdAt: 1 },
  session: {
    id: 'session-1',
    userId: 'user-1',
    label: 'Phone',
    userAgent: 'test',
    createdAt: 1,
    expiresAt: 2,
    lastSeenAt: null,
  },
  device: null,
  version: '0.9.1',
  local: true,
  mode: 'standalone',
  agentDir: '/home/me/.pi/agent',
} as unknown as Me

const savedNames: string[] = []

const auth = {
  status: 'ready',
  me,
  registrationOpen: false,
  hubMode: false,
  logout: async () => {},
  setDisplayName: async (name: string) => {
    savedNames.push(name)
  },
} as unknown as AuthContextValue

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

function model(id: string, name: string, enabled = true): ModelOption {
  return { id, name, provider: id.split('/')[0]!, reasoning: false, images: false, enabled }
}

const models = [model('anthropic/sonnet', 'Claude Sonnet'), model('anthropic/haiku', 'Claude Haiku', false)]

const providers: Provider[] = [
  {
    id: 'anthropic',
    name: 'Anthropic',
    configured: true,
    source: 'stored',
    sourceLabel: null,
    oauthSignedIn: false,
    acceptsApiKey: true,
    oauthName: null,
    modelCount: 2,
  },
  {
    id: 'openai',
    name: 'OpenAI',
    configured: false,
    source: null,
    sourceLabel: null,
    oauthSignedIn: false,
    acceptsApiKey: true,
    oauthName: null,
    modelCount: 40,
  },
]

const sessions: AuthSessionListItem[] = [
  {
    id: 'session-2',
    userId: 'user-1',
    label: 'Chrome on macOS',
    userAgent: 'x',
    createdAt: 1,
    expiresAt: 2,
    lastSeenAt: 1,
    current: false,
  },
  {
    id: 'session-1',
    userId: 'user-1',
    label: 'Safari on iPhone',
    userAgent: 'x',
    createdAt: 1,
    expiresAt: 2,
    lastSeenAt: 1,
    current: true,
  },
]

type Call = { method: string; path: string; body: unknown }
let calls: Call[] = []
const realFetch = globalThis.fetch
const realMatchMedia = window.matchMedia

beforeEach(() => {
  calls = []
  window.matchMedia = ((query: string) =>
    ({
      matches: query === '(max-width: 767px)',
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
    }) as unknown as MediaQueryList) as typeof matchMedia
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = new URL(String(input), 'http://localhost').pathname
    const method = init?.method ?? 'GET'
    calls.push({ method, path, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    const answers: Record<string, unknown> = {
      'GET /api/providers': { providers },
      'GET /auth/sessions': { sessions },
      'GET /api/security': { trustPairedDevices: false },
      'PUT /api/providers/openai/key': { ok: true },
      'PUT /api/models/default': { models, defaultModel: 'anthropic/sonnet' },
      'POST /auth/password': { ok: true },
      'DELETE /auth/sessions/session-2': { ok: true },
    }
    const answer = answers[`${method} ${path}`]
    if (answer === undefined) return new Response(JSON.stringify({ error: 'Not found.' }), { status: 404 })
    return new Response(JSON.stringify(answer), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})

afterEach(() => {
  cleanup()
  globalThis.fetch = realFetch
  window.matchMedia = realMatchMedia
  useSettingsSheet.setState({ open: false, page: 'root', stack: [] })
  window.history.pushState(null, '', '/')
})

function renderSheet(page: `section:${string}`) {
  const chat = {
    allModels: models,
    defaultModel: 'anthropic/sonnet',
    modelsLoaded: true,
    refreshModels: async () => {},
    setModel: () => {},
  } as unknown as ChatContextValue
  render(
    <TooltipProvider>
      <AuthContext.Provider value={auth}>
        <TerminalContext.Provider value={terminals}>
          <EventsContext.Provider value={{ subscribe: () => () => {} }}>
            <ChatContext.Provider value={chat}>
              <PhoneSettingsSheet />
            </ChatContext.Provider>
          </EventsContext.Provider>
        </TerminalContext.Provider>
      </AuthContext.Provider>
    </TooltipProvider>,
  )
  act(() => useSettingsSheet.getState().show(page))
}

/** What the browser does on Back: the entry below, then popstate. happy-dom's history.back() does neither. */
function systemBack(depth: number) {
  act(() => {
    window.history.replaceState({ settingsSheet: depth }, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
  })
}

test('Models on a phone: the default and model count as rows, each provider set up as a row that opens its page', async () => {
  renderSheet('section:models')
  const dialog = await screen.findByRole('dialog', { name: 'Models' })
  expect(within(dialog).getByRole('button', { name: /^Default Model/ }).textContent).toContain('Claude Sonnet')
  expect(within(dialog).getByRole('button', { name: /^Models/ }).textContent).toContain('1 of 2')
  // Only providers that are set up are listed; adding one is a row of its own, not a list of every provider.
  const anthropic = await within(dialog).findByRole('button', { name: /^Anthropic/ })
  expect(anthropic.textContent).toContain('API key saved in pi')
  expect(within(dialog).queryByText('OpenAI')).toBeNull()
  expect(within(dialog).getByRole('button', { name: 'Add Provider' })).toBeTruthy()
  expect(within(dialog).getByText('/home/me/.pi/agent/auth.json')).toBeTruthy()

  // A provider opens a page with its models and a red Remove Key at the bottom.
  act(() => {
    fireEvent.click(anthropic)
  })
  const page = screen.getByRole('dialog', { name: 'Anthropic' })
  expect(window.history.state).toMatchObject({ settingsSheet: 2 })
  expect((await within(page).findByRole('switch', { name: 'Claude Haiku' })).getAttribute('aria-checked')).toBe('false')
  expect(within(page).getByRole('button', { name: 'Replace Key' })).toBeTruthy()
  // Remove Key asks first, in an action sheet.
  act(() => {
    fireEvent.click(within(page).getByRole('button', { name: 'Remove Key' }))
  })
  const confirm = await screen.findByRole('alertdialog')
  expect(within(confirm).getByText(/no longer use Anthropic models/)).toBeTruthy()
  expect(calls.some((call) => call.method === 'DELETE')).toBe(false)
})

test('adding a provider: a searchable list, then a page with one key field and Save in the title bar', async () => {
  renderSheet('section:models')
  const dialog = await screen.findByRole('dialog', { name: 'Models' })
  await within(dialog).findByRole('button', { name: /^Anthropic/ })
  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add Provider' }))
  })
  const list = screen.getByRole('dialog', { name: 'Add Provider' })
  await within(list).findByRole('button', { name: /^OpenAI/ })
  // Only providers not set up yet.
  expect(within(list).queryByRole('button', { name: /^Anthropic/ })).toBeNull()
  fireEvent.change(within(list).getByRole('searchbox', { name: 'Search providers' }), { target: { value: 'open' } })
  act(() => {
    fireEvent.click(within(list).getByRole('button', { name: /^OpenAI/ }))
  })
  expect(window.history.state).toMatchObject({ settingsSheet: 3 })

  const page = screen.getByRole('dialog', { name: 'OpenAI' })
  await within(page).findByLabelText('OpenAI API key')
  // Save replaces Done, and waits for a key.
  const save = within(page).getByRole('button', { name: 'Save' })
  expect(within(page).queryByRole('button', { name: 'Done' })?.closest('[data-done]')).toBeTruthy()
  expect((save as HTMLButtonElement).disabled).toBe(true)
  const field = within(page).getByLabelText('OpenAI API key') as HTMLInputElement
  expect(field.type).toBe('password')
  expect(field.getAttribute('autocapitalize')).toBe('off')
  fireEvent.change(field, { target: { value: ' sk-test ' } })
  expect((save as HTMLButtonElement).disabled).toBe(false)
  fireEvent.click(save)
  await waitFor(() =>
    expect(calls.some((call) => call.method === 'PUT' && call.path === '/api/providers/openai/key')).toBe(true),
  )
  expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ key: 'sk-test' })
})

test('the default model is a choice list of the models that are on', async () => {
  renderSheet('section:models')
  const dialog = await screen.findByRole('dialog', { name: 'Models' })
  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: /^Default Model/ }))
  })
  const page = screen.getByRole('dialog', { name: 'Default Model' })
  // Haiku is off, so it cannot be the default.
  expect(within(page).getByRole('button', { name: 'Claude Sonnet' }).getAttribute('aria-pressed')).toBe('true')
  expect(within(page).queryByRole('button', { name: 'Claude Haiku' })).toBeNull()
  // The system Back returns to Models.
  systemBack(1)
  expect(screen.getByRole('dialog', { name: 'Models' })).toBeTruthy()
})

test('Account on a phone: Change Password and Signed-in Browsers are rows, Sign Out the red row at the bottom', async () => {
  renderSheet('section:account')
  const dialog = await screen.findByRole('dialog', { name: 'Account' })
  expect(within(dialog).getByText('owner@example.com')).toBeTruthy()
  expect(within(dialog).queryByRole('textbox')).toBeNull()
  await waitFor(() =>
    expect(within(dialog).getByRole('button', { name: /^Signed-in Browsers/ }).textContent).toContain('2'),
  )
  // No trust switch: no change asks for a terminal code any more (codes are only for binding a terminal).
  expect(within(dialog).queryByRole('switch', { name: 'Trust Signed-in Browsers' })).toBeNull()
  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Sign Out' }))
  })
  expect(within(await screen.findByRole('alertdialog')).getByText('Sign out of the desk in this browser?')).toBeTruthy()
})

test('the display name: a row with its value, a page with one field, Save in the title bar', async () => {
  savedNames.length = 0
  renderSheet('section:account')
  const dialog = await screen.findByRole('dialog', { name: 'Account' })
  const row = within(dialog).getByRole('button', { name: /^Display Name/ })
  expect(row.textContent).toContain('Not Set')
  act(() => {
    fireEvent.click(row)
  })
  const page = screen.getByRole('dialog', { name: 'Display Name' })
  const save = within(page).getByRole('button', { name: 'Save' }) as HTMLButtonElement
  expect(save.disabled).toBe(true)
  fireEvent.change(within(page).getByRole('textbox', { name: 'Display name' }), { target: { value: ' Albert ' } })
  expect(save.disabled).toBe(false)
  fireEvent.click(save)
  await waitFor(() => expect(savedNames).toEqual(['Albert']))
})

test('changing the password: three fields, checked as typed, Save in the title bar', async () => {
  renderSheet('section:account')
  const dialog = await screen.findByRole('dialog', { name: 'Account' })
  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Change Password' }))
  })
  const page = screen.getByRole('dialog', { name: 'Change Password' })
  const current = within(page).getByLabelText('Current') as HTMLInputElement
  const next = within(page).getByLabelText('New') as HTMLInputElement
  const verify = within(page).getByLabelText('Verify') as HTMLInputElement
  expect([current.autocomplete, next.autocomplete, verify.autocomplete]).toEqual([
    'current-password',
    'new-password',
    'new-password',
  ])
  expect([current, next, verify].map((field) => field.getAttribute('enterkeyhint'))).toEqual(['next', 'next', 'go'])
  const save = within(page).getByRole('button', { name: 'Save' }) as HTMLButtonElement
  expect(save.disabled).toBe(true)

  // Problems show as they are typed, before Save.
  fireEvent.change(next, { target: { value: 'short' } })
  expect(within(page).getByRole('alert').textContent).toBe('Use at least 8 characters.')
  fireEvent.change(next, { target: { value: 'long enough' } })
  fireEvent.change(verify, { target: { value: 'long enougb' } })
  expect(within(page).getByRole('alert').textContent).toBe('The new passwords do not match.')
  fireEvent.change(verify, { target: { value: 'long enough' } })
  fireEvent.change(current, { target: { value: 'old password' } })
  expect(within(page).queryByRole('alert')).toBeNull()
  expect(save.disabled).toBe(false)
  fireEvent.click(save)
  await waitFor(() => expect(calls.some((call) => call.path === '/auth/password')).toBe(true))
  expect(calls.find((call) => call.path === '/auth/password')?.body).toEqual({
    currentPassword: 'old password',
    newPassword: 'long enough',
  })
})

test('signed-in browsers: this one first, each opens a page that signs it out after asking', async () => {
  renderSheet('section:account')
  const dialog = await screen.findByRole('dialog', { name: 'Account' })
  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: /^Signed-in Browsers/ }))
  })
  const list = screen.getByRole('dialog', { name: 'Signed-in Browsers' })
  const rows = await within(list).findAllByRole('button', { name: /on (iPhone|macOS)/ })
  expect(rows.map((row) => row.textContent)).toEqual([
    expect.stringContaining('Safari on iPhone'),
    expect.stringContaining('Chrome on macOS'),
  ])
  expect(rows[0]!.textContent).toContain('This Browser')
  act(() => {
    fireEvent.click(rows[1]!)
  })
  const page = await screen.findByRole('dialog', { name: 'Chrome on macOS' })
  act(() => {
    fireEvent.click(within(page).getByRole('button', { name: 'Sign Out This Browser' }))
  })
  const confirm = await screen.findByRole('alertdialog')
  act(() => {
    fireEvent.click(within(confirm).getByRole('button', { name: 'Sign Out' }))
  })
  await waitFor(() =>
    expect(calls.some((call) => call.method === 'DELETE' && call.path === '/auth/sessions/session-2')).toBe(true),
  )
})

test('Back walks the pages one at a time, then the list; a deep-linked page goes straight back to the list', async () => {
  renderSheet('section:account')
  const dialog = await screen.findByRole('dialog', { name: 'Account' })
  // The deep-linked section shares the sheet's entry.
  expect(useSettingsSheet.getState().stack).toEqual([{ page: 'section:account', depth: 1 }])
  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: /^Signed-in Browsers/ }))
  })
  expect(useSettingsSheet.getState().page).toBe('section:account/browsers')
  systemBack(1)
  expect(useSettingsSheet.getState().page).toBe('section:account')
  // Back on the deep-linked page leaves it for the list, with no history of its own to unwind.
  act(() => {
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Account' })).getByRole('button', { name: 'Back' }))
  })
  expect(useSettingsSheet.getState().page).toBe('root')
  expect(screen.getByRole('dialog', { name: 'Settings' })).toBeTruthy()
})
