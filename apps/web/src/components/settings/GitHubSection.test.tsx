import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext } from '@/state/events-context'
import { useSettingsSheet } from '@/state/settings-sheet'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { GitHubAccountStatus, GitHubDevicePoll, GitHubHostRepo, GitHubStatus, Me } from '@/types'
import { browser, resetGitHubAccount } from './github-data'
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
  setDisplayName: async () => {},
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
/** The account's GitHub link (`/auth/github`), and what each device-flow poll answers. */
let account: GitHubAccountStatus
let polls: GitHubDevicePoll[]
/** The host's repositories (`/api/github/repos`); null without the account's GitHub. */
let hostRepos: GitHubHostRepo[] | null

const unlinked: GitHubAccountStatus = {
  web: false,
  available: true,
  linked: false,
  login: null,
  avatarUrl: null,
  needsReconnect: false,
  installUrl: 'https://github.com/apps/agent-desk/installations/new',
  installations: null,
}
const linkedAccount: GitHubAccountStatus = { ...unlinked, linked: true, login: 'octo-account', installations: 2 }
const realFetch = globalThis.fetch
const realMatchMedia = window.matchMedia

beforeEach(() => {
  calls = []
  current = disconnected
  refuse = false
  account = unlinked
  polls = []
  hostRepos = null
  resetGitHubAccount()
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
    calls.push({ method, path: `${path}${new URL(String(input), 'http://localhost').search}`, body })
    if (method === 'PUT' && path === '/api/github/token') {
      if (refuse) return Response.json({ error: 'GitHub refused this token.' }, { status: 400 })
      current = connected
    }
    if (method === 'DELETE' && path === '/api/github/token') current = disconnected
    if (path === '/api/github/repos') return Response.json({ repos: hostRepos })
    if (path.startsWith('/api/github')) return Response.json(current)
    if (path === '/auth/github/authorize') {
      return Response.json({ url: 'https://github.com/login/oauth/authorize?client_id=Iv1.test&state=abc' })
    }
    if (path === '/auth/github' && method === 'DELETE') account = unlinked
    if (path === '/auth/github') return Response.json(account)
    if (path === '/auth/github/device') {
      return Response.json({
        userCode: 'ABCD-1234',
        verificationUri: 'https://github.com/login/device',
        expiresAt: Date.now() + 900_000,
        interval: 5,
      })
    }
    if (path === '/auth/github/device/poll') {
      const answer = polls.shift() ?? { status: 'pending', interval: 5 }
      if (answer.status === 'linked') account = answer.account
      return Response.json(answer)
    }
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

/** Settings → GitHub → Use a Token Instead, on a phone. */
async function openHostToken() {
  const dialog = await screen.findByRole('dialog', { name: 'GitHub' })
  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Use a Token Instead' }))
  })
}

test('GitHub on a phone: Add Token opens a page, Connect saves it, and the account shows', async () => {
  wrap(<PhoneSettingsSheet />)
  act(() => useSettingsSheet.getState().show('section:github'))
  // The host's own token sits under "Use a Token Instead", below the account.
  await openHostToken()
  const dialog = await screen.findByRole('dialog', { name: 'Host Token' })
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
    window.history.replaceState({ settingsSheet: 2 }, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
  })
  const account = await screen.findByRole('dialog', { name: 'Host Token' })
  expect(await within(account).findByText('octo')).toBeTruthy()
  expect(within(account).getByRole('button', { name: 'Disconnect' })).toBeTruthy()
})

test('GitHub on a phone: a connected account, and Disconnect confirmed in an action sheet', async () => {
  current = connected
  wrap(<PhoneSettingsSheet />)
  act(() => useSettingsSheet.getState().show('section:github'))
  await openHostToken()
  const dialog = await screen.findByRole('dialog', { name: 'Host Token' })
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
  fireEvent.click(await screen.findByRole('button', { name: 'Use a Token' }))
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

test('GitHub on a phone: Connect GitHub shows a code to type on github.com, and the account once GitHub confirms', async () => {
  const opened: string[] = []
  const realOpen = window.open
  window.open = ((url: string) => {
    opened.push(url)
    return null
  }) as typeof window.open
  const writes: string[] = []
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => void writes.push(text) },
  })
  try {
    wrap(<PhoneSettingsSheet />)
    act(() => useSettingsSheet.getState().show('section:github'))
    const dialog = await screen.findByRole('dialog', { name: 'GitHub' })
    act(() => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Connect GitHub' }))
    })
    const page = await screen.findByRole('dialog', { name: 'Connect GitHub' })
    expect(await within(page).findByLabelText('Code ABCD-1234')).toBeTruthy()
    expect(calls.some((call) => call.method === 'POST' && call.path === '/auth/github/device')).toBe(true)

    // One tap copies the code and opens GitHub's page for it.
    fireEvent.click(within(page).getByRole('button', { name: 'Copy Code & Open GitHub' }))
    await waitFor(() => expect(writes).toEqual(['ABCD-1234']))
    expect(opened).toEqual(['https://github.com/login/device'])

    // Coming back to the page asks at once; GitHub confirms and the account is linked.
    polls = [{ status: 'linked', account: linkedAccount }]
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    await waitFor(() =>
      expect(calls.filter((call) => call.path === '/auth/github/device/poll').length).toBeGreaterThan(0),
    )
  } finally {
    window.open = realOpen
  }
})

test('GitHub on a phone: the linked account, its repositories, and Disconnect', async () => {
  account = linkedAccount
  wrap(<PhoneSettingsSheet />)
  act(() => useSettingsSheet.getState().show('section:github'))
  const dialog = await screen.findByRole('dialog', { name: 'GitHub' })
  expect(await within(dialog).findByText('octo-account')).toBeTruthy()
  expect(within(dialog).getByText('Installed on 2 accounts')).toBeTruthy()
  expect(within(dialog).getByRole('button', { name: 'Manage Repositories' })).toBeTruthy()

  fireEvent.click(within(dialog).getByRole('button', { name: 'Disconnect' }))
  const confirm = await screen.findByRole('alertdialog')
  expect(within(confirm).getByText(/until GitHub is connected again/)).toBeTruthy()
  await act(async () => {
    fireEvent.click(within(confirm).getByRole('button', { name: 'Disconnect' }))
  })
  await waitFor(() => expect(calls.some((call) => call.method === 'DELETE' && call.path === '/auth/github')).toBe(true))
  expect(await within(dialog).findByRole('button', { name: 'Connect GitHub' })).toBeTruthy()
})

test('GitHub on a computer: a code to type on github.com, waiting, and the account it links', async () => {
  window.matchMedia = realMatchMedia
  polls = [
    { status: 'pending', interval: 5 },
    { status: 'linked', account: linkedAccount },
  ]
  wrap(<GitHubSection />)
  expect(await screen.findByLabelText('Code ABCD-1234')).toBeTruthy()
  expect(screen.getByText(/Waiting for GitHub/)).toBeTruthy()
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'))
    await new Promise((resolve) => setTimeout(resolve, 30))
  })
  expect(await screen.findByText('octo-account')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Disconnect' })).toBeTruthy()
})

test('no GitHub App on this desk: the account says so, and the host token still works', async () => {
  account = { ...unlinked, available: false, installUrl: null }
  wrap(<PhoneSettingsSheet />)
  act(() => useSettingsSheet.getState().show('section:github'))
  const dialog = await screen.findByRole('dialog', { name: 'GitHub' })
  expect(await within(dialog).findByText('Not available')).toBeTruthy()
  expect(within(dialog).queryByRole('button', { name: 'Connect GitHub' })).toBeNull()
  expect(within(dialog).getByRole('button', { name: 'Use a Token Instead' })).toBeTruthy()
})

/** Where the page sent the window, instead of leaving the test. */
function watchLeaving() {
  const left: string[] = []
  const real = browser.assign
  browser.assign = (url) => void left.push(url)
  return { left, restore: () => (browser.assign = real) }
}

test('one tap on a phone: Connect GitHub sends this window to GitHub, coming back to Settings → GitHub', async () => {
  account = { ...unlinked, web: true }
  const leaving = watchLeaving()
  try {
    wrap(<PhoneSettingsSheet />)
    act(() => useSettingsSheet.getState().show('section:github'))
    const dialog = await screen.findByRole('dialog', { name: 'GitHub' })
    expect(await within(dialog).findByText('You approve it on GitHub and come straight back here.')).toBeTruthy()
    // The code stays one row away, for a browser that cannot come back.
    expect(within(dialog).getByRole('button', { name: 'Use a Code Instead' })).toBeTruthy()

    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Connect GitHub' }))
    })
    await waitFor(() =>
      expect(leaving.left).toEqual(['https://github.com/login/oauth/authorize?client_id=Iv1.test&state=abc']),
    )
    expect(calls.find((call) => call.path === '/auth/github/authorize')?.body).toEqual({
      returnTo: '#/settings/github',
    })
    // No code was asked for: this is the one-tap way.
    expect(calls.some((call) => call.path === '/auth/github/device')).toBe(false)
  } finally {
    leaving.restore()
  }
})

test('one tap on a computer: Connect GitHub goes to GitHub; Use a Code shows a code instead', async () => {
  window.matchMedia = realMatchMedia
  account = { ...unlinked, web: true }
  const leaving = watchLeaving()
  try {
    wrap(<GitHubSection />)
    // Found outside act: inside it React holds the update that shows the button.
    const connect = await screen.findByRole('button', { name: 'Connect GitHub' })
    await act(async () => {
      fireEvent.click(connect)
    })
    await waitFor(() => expect(leaving.left).toHaveLength(1))
    fireEvent.click(screen.getByRole('button', { name: 'Use a Code' }))
    expect(await screen.findByLabelText('Code ABCD-1234')).toBeTruthy()
  } finally {
    leaving.restore()
  }
})

test('back from GitHub: linked shows the account; declined or failed says so; the address is cleaned', async () => {
  window.matchMedia = realMatchMedia
  account = linkedAccount
  window.history.replaceState(null, '', '/?github=linked#/settings/github')
  const linked = wrap(<GitHubSection />)
  expect(await screen.findByText('octo-account')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(window.location.search).toBe('')
  expect(window.location.hash).toBe('#/settings/github')
  linked.unmount()

  resetGitHubAccount()
  account = { ...unlinked, web: true }
  window.history.replaceState(null, '', '/?github=denied#/settings/github')
  const declined = wrap(<GitHubSection />)
  expect((await screen.findByRole('alert')).textContent).toBe('GitHub was not connected: authorization was declined.')
  declined.unmount()

  resetGitHubAccount()
  window.history.replaceState(
    null,
    '',
    '/?github=error&reason=Finish%20connecting%20GitHub%20in%20the%20browser%20that%20started%20it.#/settings/github',
  )
  wrap(<GitHubSection />)
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Finish connecting GitHub in the browser that started it.',
  )
  expect(window.location.search).toBe('')
})

const REPOS: GitHubHostRepo[] = [
  {
    repo: 'acme/app',
    projects: ['App'],
    installed: false,
    installUrl: 'https://github.com/apps/agent-desk/installations/new',
  },
  {
    repo: 'octo/docs',
    projects: ['Docs', 'Site'],
    installed: true,
    installUrl: 'https://github.com/settings/installations/5',
  },
]

test('Repositories on a phone: Install on the ones the App is not on, and checked again on coming back', async () => {
  account = linkedAccount
  hostRepos = REPOS
  const opened: string[] = []
  const realOpen = window.open
  window.open = ((url: string) => void opened.push(url)) as unknown as typeof window.open
  try {
    wrap(<PhoneSettingsSheet />)
    act(() => useSettingsSheet.getState().show('section:github'))
    const dialog = await screen.findByRole('dialog', { name: 'GitHub' })
    const install = await within(dialog).findByRole('button', { name: /^acme\/app/ })
    expect(install.textContent).toContain('Install')
    expect(install.textContent).toContain('App')
    expect(within(dialog).getByText('octo/docs').closest('div')?.parentElement?.textContent).toContain('Installed')
    fireEvent.click(install)
    expect(opened).toEqual(['https://github.com/apps/agent-desk/installations/new'])

    // Back from GitHub: asked again past the server's cache.
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'))
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    expect(calls.some((call) => call.path === '/api/github/repos?fresh=1')).toBe(true)
  } finally {
    window.open = realOpen
  }
})

test('Repositories on a computer, and none at all without the account linked', async () => {
  window.matchMedia = realMatchMedia
  account = linkedAccount
  hostRepos = REPOS
  const linked = wrap(<GitHubSection />)
  expect(await screen.findByText('acme/app')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Install' })).toBeTruthy()
  // SettingsRow writes the hint twice (beside the label on wide screens, under it on narrow ones).
  expect(screen.getAllByText('Docs, Site').length).toBeGreaterThan(0)
  linked.unmount()

  resetGitHubAccount()
  calls = []
  account = unlinked
  wrap(<GitHubSection />)
  await screen.findByRole('button', { name: 'Use a Token' })
  expect(screen.queryByText('acme/app')).toBeNull()
  expect(calls.some((call) => call.path.startsWith('/api/github/repos'))).toBe(false)
})
