import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext } from '@/state/events-context'
import { useSettingsSheet } from '@/state/settings-sheet'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { GitHubStatus, Me } from '@/types'
import { GitHubSection } from './GitHubSection'
import { PhoneSettingsSheet } from './PhoneSettings'

/*
 * Settings → GitHub (DESIGN.md → Phone → Pull request): the token the host reads chats' pull requests with.
 * Pasted, checked by the server with GitHub, never shown again; Disconnect removes it.
 */

const me = {
  user: { id: 'user-1', email: 'owner@example.com', role: 'owner', createdAt: 1 },
  session: { id: 's', userId: 'user-1', label: 'Phone', userAgent: 't', createdAt: 1, expiresAt: 2, lastSeenAt: null },
  device: null,
  version: '0.9.1',
  local: true,
  mode: 'standalone',
} as unknown as Me

const auth = {
  status: 'ready',
  me,
  registrationOpen: false,
  hubMode: false,
  logout: async () => {},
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

const disconnected: GitHubStatus = { connected: false, source: null, user: null, scopes: null }
const connected: GitHubStatus = {
  connected: true,
  source: 'stored',
  user: { login: 'octo', avatarUrl: null },
  scopes: null,
}

type Call = { method: string; path: string; body: unknown }
let calls: Call[] = []
let current: GitHubStatus
let refuse = false
const realFetch = globalThis.fetch
const realMatchMedia = window.matchMedia

beforeEach(() => {
  calls = []
  current = disconnected
  refuse = false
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
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path, body })
    if (method === 'PUT' && path === '/api/github/token') {
      if (refuse) return Response.json({ error: 'GitHub refused this token.' }, { status: 400 })
      current = connected
    }
    if (method === 'DELETE' && path === '/api/github/token') current = disconnected
    if (path.startsWith('/api/github')) return Response.json(current)
    return Response.json({ error: 'Not found.' }, { status: 404 })
  }) as typeof fetch
})

afterEach(() => {
  cleanup()
  globalThis.fetch = realFetch
  window.matchMedia = realMatchMedia
  useSettingsSheet.setState({ open: false, page: 'root', stack: [] })
  window.history.pushState(null, '', '/')
})

function wrap(children: React.ReactNode) {
  return render(
    <TooltipProvider>
      <AuthContext.Provider value={auth}>
        <TerminalContext.Provider value={terminals}>
          <EventsContext.Provider value={{ subscribe: () => () => {} }}>
            <ChatContext.Provider value={{} as ChatContextValue}>{children}</ChatContext.Provider>
          </EventsContext.Provider>
        </TerminalContext.Provider>
      </AuthContext.Provider>
    </TooltipProvider>,
  )
}

test('GitHub on a phone: Add Token opens a page, Connect saves it, and the account shows', async () => {
  wrap(<PhoneSettingsSheet />)
  act(() => useSettingsSheet.getState().show('section:github'))
  const dialog = await screen.findByRole('dialog', { name: 'GitHub' })
  const add = await within(dialog).findByRole('button', { name: 'Add Token' })
  expect(within(dialog).getByRole('link', { name: 'Create a fine-grained token' }).getAttribute('href')).toContain(
    'pull_requests=read',
  )

  act(() => {
    fireEvent.click(add)
  })
  const page = screen.getByRole('dialog', { name: 'GitHub Token' })
  const field = within(page).getByLabelText('GitHub token') as HTMLInputElement
  expect(field.type).toBe('password')
  expect(field.getAttribute('enterkeyhint')).toBe('go')
  const connect = within(page).getByRole('button', { name: 'Connect' }) as HTMLButtonElement
  expect(connect.disabled).toBe(true)

  fireEvent.change(field, { target: { value: '  github_pat_abc  ' } })
  await act(async () => {
    fireEvent.click(connect)
  })
  expect(calls.find((call) => call.method === 'PUT')).toEqual({
    method: 'PUT',
    path: '/api/github/token',
    body: { token: 'github_pat_abc' },
  })
  // Saved: the page goes back (the browser's Back, simulated: happy-dom's history.go neither moves nor fires).
  act(() => {
    window.history.replaceState({ settingsSheet: 1 }, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
  })
  const account = await screen.findByRole('dialog', { name: 'GitHub' })
  expect(await within(account).findByText('octo')).toBeTruthy()
  expect(within(account).getByRole('button', { name: 'Disconnect' })).toBeTruthy()
})

test('GitHub on a phone: a connected account, and Disconnect confirmed in an action sheet', async () => {
  current = connected
  wrap(<PhoneSettingsSheet />)
  act(() => useSettingsSheet.getState().show('section:github'))
  const dialog = await screen.findByRole('dialog', { name: 'GitHub' })
  expect(await within(dialog).findByText('octo')).toBeTruthy()
  expect(within(dialog).getByText('A token saved on this host')).toBeTruthy()
  expect(within(dialog).getByRole('button', { name: 'Replace Token' })).toBeTruthy()

  fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }))
  const confirm = await screen.findByRole('alertdialog')
  expect(within(confirm).getByText(/no longer show their pull requests/)).toBeTruthy()
  await act(async () => {
    fireEvent.click(within(confirm).getByRole('button', { name: 'Disconnect' }))
  })
  await waitFor(() =>
    expect(calls.some((call) => call.method === 'DELETE' && call.path === '/api/github/token')).toBe(true),
  )
  expect(await within(dialog).findByRole('button', { name: 'Add Token' })).toBeTruthy()
})

test('GitHub on a computer: a refused token says so under the field; a good one shows the account', async () => {
  window.matchMedia = realMatchMedia
  wrap(<GitHubSection />)
  const field = (await screen.findByLabelText('GitHub token')) as HTMLInputElement
  refuse = true
  fireEvent.change(field, { target: { value: 'ghp_wrong' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
  })
  expect((await screen.findByRole('alert')).textContent).toBe('GitHub refused this token.')

  refuse = false
  fireEvent.change(field, { target: { value: 'ghp_right' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Connect' }))
  })
  expect(await screen.findByText('octo')).toBeTruthy()
  expect(screen.queryByLabelText('GitHub token')).toBeNull()
  expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy()
})
