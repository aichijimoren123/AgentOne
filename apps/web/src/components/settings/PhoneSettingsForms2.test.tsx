import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext } from '@/state/events-context'
import { useProjects } from '@/state/projects-store'
import { useSettingsSheet } from '@/state/settings-sheet'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Me, Project, Schedule, Session, WakePolicy, Webhook } from '@/types'
import { NewWorkspaceSheet } from '@/components/projects/NewWorkspaceSheet'
import { PhoneSettingsSheet } from './PhoneSettings'

/*
 * New Workspace and Background updates on a phone (DESIGN.md → Phone → Forms): choosing before typing, one thing
 * per page, the action in the title bar.
 */

const auth = {
  status: 'ready',
  me: { user: { id: 'u', email: 'owner@example.com', role: 'owner', createdAt: 1 }, local: true } as unknown as Me,
  registrationOpen: false,
  hubMode: false,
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

const existing: Project = {
  id: 'p1',
  name: 'app',
  slug: 'app',
  workspacePath: '/home/me/code/app',
  createdAt: 1,
  branch: 'main',
}

const folders: Record<string, { parent: string | null; folders: string[] }> = {
  '/home/me': { parent: '/home', folders: ['code', 'notes'] },
  '/home/me/code': { parent: '/home/me', folders: ['app', 'site'] },
  '/home/me/code/site': { parent: '/home/me/code', folders: [] },
  '/home/me/code/app': { parent: '/home/me/code', folders: [] },
}

const policy: WakePolicy = {
  enabled: true,
  quietHours: { start: '22:00', end: '08:00' },
  timeZone: 'Asia/Shanghai',
  maxPerChatPerHour: 3,
  maxPerDay: null,
}

const schedule: Schedule = {
  id: 'sch-1',
  sessionId: 's1',
  sessionTitle: 'Release',
  note: 'Review PRs',
  spec: { kind: 'daily' },
  description: 'Every weekday at 09:00 (Asia/Shanghai)',
  enabled: true,
  nextRunAt: Date.now() + 3_600_000 * 20,
  lastRunAt: null,
  runCount: 0,
  createdBy: 'model',
  createdAt: 1,
  command: null,
  urgent: false,
}

const webhook: Webhook = {
  id: 'hook-1',
  sessionId: 's1',
  sessionTitle: 'Release',
  name: 'GitHub CI',
  path: '/api/hooks/hook-1',
  secretHint: 'f69Q',
  urgent: false,
  enabled: true,
  useCount: 2,
  lastUsedAt: null,
  createdAt: 1,
}

type Call = { method: string; path: string; query: string; body: unknown }
let calls: Call[] = []
const realFetch = globalThis.fetch
const realMatchMedia = window.matchMedia

beforeEach(() => {
  // The page's own entry, as a browser has under any sheet: closing a sheet goes back to it. (Without one,
  // happy-dom's history starts at about:blank, and going back lands there for every test after.)
  window.history.pushState(null, '', 'http://localhost:3000/')
  calls = []
  localStorage.clear()
  useProjects.setState({ projects: [existing], folder: null })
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
    const url = new URL(String(input), 'http://localhost')
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path: url.pathname, query: url.search, body })
    const reply = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
    if (url.pathname === '/api/folders') {
      const asked = url.searchParams.get('path') ?? ''
      const path = asked === '~' ? '/home/me' : asked
      const listing = folders[path]
      if (!listing) return reply({ error: 'No such folder.' }, 404)
      return reply({ path, home: '/home/me', truncated: false, ...listing })
    }
    if (method === 'POST' && url.pathname === '/api/projects') {
      return reply({ project: { ...existing, id: 'p2', name: body.name, workspacePath: body.workspacePath } })
    }
    const answers: Record<string, unknown> = {
      'GET /api/wake-policy': { policy, serverTimeZone: 'Asia/Shanghai' },
      'PUT /api/wake-policy': { policy: { ...policy, ...body }, serverTimeZone: 'Asia/Shanghai' },
      'GET /api/schedules': { schedules: [schedule] },
      'GET /api/webhooks': { webhooks: [webhook] },
      'POST /api/webhooks': { webhook: { ...webhook, id: 'hook-2', name: body?.name }, secret: 'secret-123' },
      'GET /api/push': { publicKey: 'k', endpoints: [], subscriptions: [] },
    }
    const answer = answers[`${method} ${url.pathname}`]
    return answer === undefined ? reply({ error: 'Not found.' }, 404) : reply(answer)
  }) as typeof fetch
})

afterEach(async () => {
  cleanup()
  // A sheet that closed unwinds its history entries with history.go, which happy-dom applies a little later:
  // let it land here rather than in the next test.
  await new Promise((resolve) => setTimeout(resolve, 20))
  globalThis.fetch = realFetch
  window.matchMedia = realMatchMedia
  useSettingsSheet.setState({ open: false, page: 'root', stack: [] })
  window.history.pushState(null, '', '/')
})

function chatValue() {
  return {
    sessions: [
      { id: 's1', title: 'Release' },
      { id: 's2', title: 'Docs' },
    ] as Session[],
    addProject: (name: string, path: string) => useProjects.getState().addProject(name, path),
    openSession: () => {},
    allModels: [],
    modelsLoaded: true,
    refreshModels: async () => {},
  } as unknown as ChatContextValue
}

function Providers({ children }: { children: React.ReactNode }) {
  return (
    <TooltipProvider>
      <AuthContext.Provider value={auth}>
        <TerminalContext.Provider value={terminals}>
          <EventsContext.Provider value={{ subscribe: () => () => {} }}>
            <ChatContext.Provider value={chatValue()}>{children}</ChatContext.Provider>
          </EventsContext.Provider>
        </TerminalContext.Provider>
      </AuthContext.Provider>
    </TooltipProvider>
  )
}

function renderWorkspaceSheet() {
  const added: string[] = []
  const closed: boolean[] = []
  render(
    <Providers>
      <NewWorkspaceSheet open onOpenChange={(open) => closed.push(!open)} onAdded={(id) => added.push(id)} />
    </Providers>,
  )
  return { added, closed }
}

test('adding a workspace starts on the folders: a tap goes in, Add adds the one showing, named after it', async () => {
  const { added } = renderWorkspaceSheet()
  const dialog = await screen.findByRole('dialog', { name: 'Add Workspace' })
  // Nothing to type first: the home folder's folders, one row each.
  const code = await within(dialog).findByRole('button', { name: 'code' })
  expect(within(dialog).getByRole('button', { name: 'notes' })).toBeTruthy()
  expect(within(dialog).queryByRole('textbox')).toBeNull()
  fireEvent.click(code)
  const site = await within(dialog).findByRole('button', { name: 'site' })
  expect(within(dialog).getByText('~/code')).toBeTruthy()
  fireEvent.click(site)
  await within(dialog).findByText('~/code/site')

  fireEvent.click(within(dialog).getByRole('button', { name: 'Add' }))
  await waitFor(() => expect(added).toEqual(['p2']))
  expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
    name: 'site',
    workspacePath: '/home/me/code/site',
  })
})

test('a folder that already is a workspace reads Open and opens it without adding another', async () => {
  const { added } = renderWorkspaceSheet()
  const dialog = await screen.findByRole('dialog', { name: 'Add Workspace' })
  fireEvent.click(await within(dialog).findByRole('button', { name: 'code' }))
  fireEvent.click(await within(dialog).findByRole('button', { name: 'app' }))
  await within(dialog).findByText('~/code/app')
  fireEvent.click(within(dialog).getByRole('button', { name: 'Open' }))
  await waitFor(() => expect(added).toEqual(['p1']))
  expect(calls.some((call) => call.method === 'POST')).toBe(false)
})

test('typing a path is the fallback: a page with Path and Name, Add waiting for a path', async () => {
  const { added } = renderWorkspaceSheet()
  const dialog = await screen.findByRole('dialog', { name: 'Add Workspace' })
  fireEvent.click(within(dialog).getByRole('button', { name: 'Type a Path' }))
  const page = screen.getByRole('dialog', { name: 'Type a Path' })
  const add = within(page).getByRole('button', { name: 'Add' }) as HTMLButtonElement
  expect(add.disabled).toBe(true)
  const path = within(page).getByLabelText('Path') as HTMLInputElement
  expect([
    path.getAttribute('autocapitalize'),
    path.getAttribute('autocorrect'),
    path.getAttribute('enterkeyhint'),
  ]).toEqual(['off', 'off', 'next'])
  fireEvent.change(path, { target: { value: '/srv/api/' } })
  // The name defaults to the folder's.
  expect((within(page).getByLabelText('Name') as HTMLInputElement).placeholder).toBe('api')
  expect(add.disabled).toBe(false)
  fireEvent.click(add)
  await waitFor(() => expect(added).toEqual(['p2']))
  expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ name: 'api', workspacePath: '/srv/api/' })
})

function renderBackground() {
  render(
    <Providers>
      <PhoneSettingsSheet />
    </Providers>,
  )
  act(() => useSettingsSheet.getState().show('section:background'))
}

test('Background updates on a phone: the main switch, then Notifications, Schedules, Webhooks as rows with counts', async () => {
  renderBackground()
  const dialog = await screen.findByRole('dialog', { name: 'Background updates' })
  expect((await within(dialog).findByRole('switch', { name: 'Let Chats Speak Up' })).getAttribute('aria-checked')).toBe(
    'true',
  )
  await waitFor(() => expect(within(dialog).getByRole('button', { name: /^Schedules/ }).textContent).toContain('1'))
  await waitFor(() => expect(within(dialog).getByRole('button', { name: /^Webhooks/ }).textContent).toContain('1'))
  // Quiet hours and limits are rows with their values; the long webhook notes are not on this page.
  expect((within(dialog).getByLabelText('From') as HTMLInputElement).value).toBe('22:00')
  expect((within(dialog).getByLabelText('Per Chat, Per Hour') as HTMLInputElement).value).toBe('3')
  expect((within(dialog).getByLabelText('All Chats, Per Day') as HTMLInputElement).placeholder).toBe('No limit')
  expect(within(dialog).queryByText(/X-Hub-Signature-256/)).toBeNull()

  // A limit saves when the field is left, with the numeric keypad.
  const limit = within(dialog).getByLabelText('Per Chat, Per Hour') as HTMLInputElement
  expect(limit.inputMode).toBe('numeric')
  fireEvent.change(limit, { target: { value: '5' } })
  fireEvent.blur(limit)
  await waitFor(() => expect(calls.find((call) => call.method === 'PUT')?.body).toEqual({ maxPerChatPerHour: 5 }))
})

test('a schedule opens its own page with Run Now and a red Delete that asks first', async () => {
  renderBackground()
  const dialog = await screen.findByRole('dialog', { name: 'Background updates' })
  await waitFor(() => expect(within(dialog).getByRole('button', { name: /^Schedules/ }).textContent).toContain('1'))
  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: /^Schedules/ }))
  })
  const list = screen.getByRole('dialog', { name: 'Schedules' })
  await within(list).findByRole('button', { name: /^Review PRs/ })
  act(() => {
    fireEvent.click(within(list).getAllByRole('button', { name: /^Review PRs/ })[0]!)
  })
  const page = screen.getByRole('dialog', { name: 'Schedule' })
  expect(within(page).getByText('Every weekday at 09:00 (Asia/Shanghai)')).toBeTruthy()
  expect(within(page).getByRole('button', { name: 'Run Now' })).toBeTruthy()
  act(() => {
    fireEvent.click(within(page).getByRole('button', { name: 'Delete Schedule' }))
  })
  expect(within(await screen.findByRole('alertdialog')).getByText(/Review PRs/)).toBeTruthy()
  expect(calls.some((call) => call.method === 'DELETE')).toBe(false)
})

test('a new webhook: name, the chat it wakes from a list, Create in the title bar, then the secret to copy', async () => {
  renderBackground()
  const dialog = await screen.findByRole('dialog', { name: 'Background updates' })
  await waitFor(() => expect(within(dialog).getByRole('button', { name: /^Webhooks/ }).textContent).toContain('1'))
  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: /^Webhooks/ }))
  })
  act(() => {
    fireEvent.click(
      within(screen.getByRole('dialog', { name: 'Webhooks' })).getByRole('button', { name: 'New Webhook' }),
    )
  })
  let form = screen.getByRole('dialog', { name: 'New Webhook' })
  const create = () =>
    within(screen.getByRole('dialog', { name: 'New Webhook' })).getByRole('button', { name: 'Create' })
  expect((create() as HTMLButtonElement).disabled).toBe(true)
  fireEvent.change(within(form).getByLabelText('Name'), { target: { value: 'Deploys' } })

  // The chat is a choice list on a page of its own; what was typed is still there after it.
  act(() => {
    fireEvent.click(within(form).getByRole('button', { name: /^Wakes/ }))
  })
  act(() => {
    fireEvent.click(within(screen.getByRole('dialog', { name: 'Chat It Wakes' })).getByRole('button', { name: 'Docs' }))
  })
  // Choosing goes back one entry: what the browser does on Back (happy-dom's history.back() does nothing).
  act(() => {
    window.history.replaceState({ settingsSheet: 3 }, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
  })
  form = screen.getByRole('dialog', { name: 'New Webhook' })
  expect((within(form).getByLabelText('Name') as HTMLInputElement).value).toBe('Deploys')
  expect(within(form).getByRole('button', { name: /^Wakes/ }).textContent).toContain('Docs')

  fireEvent.click(create())
  await within(form).findByText('secret-123')
  expect(calls.find((call) => call.method === 'POST')?.body).toEqual({
    sessionId: 's2',
    name: 'Deploys',
    urgent: false,
  })
  expect(within(form).getByRole('button', { name: 'Copy secret' })).toBeTruthy()
})

/** The browser's Back to an entry: the state below, then popstate (happy-dom's history.back() does neither). */
function systemBackTo(state: Record<string, unknown> | null) {
  act(() => {
    window.history.replaceState(state, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  })
}

test('Add Workspace takes history entries, so the system Back leaves Type a Path, then closes the sheet', async () => {
  window.history.pushState({ page: 'workspaces' }, '', '/#/hosts/host-1')
  const { closed } = renderWorkspaceSheet()
  const dialog = await screen.findByRole('dialog', { name: 'Add Workspace' })
  // Opening pushed an entry over the workspaces page, which keeps its own state and URL.
  expect(window.history.state).toEqual({ page: 'workspaces', workspaceSheet: 1 })
  expect(window.location.hash).toBe('#/hosts/host-1')

  act(() => {
    fireEvent.click(within(dialog).getByRole('button', { name: 'Type a Path' }))
  })
  expect(screen.getByRole('dialog', { name: 'Type a Path' })).toBeTruthy()
  expect(window.history.state).toEqual({ page: 'workspaces', workspaceSheet: 2 })

  // Back from Type a Path: the folders again, the sheet still open.
  systemBackTo({ page: 'workspaces', workspaceSheet: 1 })
  expect(screen.getByRole('dialog', { name: 'Add Workspace' })).toBeTruthy()
  expect(closed).toEqual([])

  // Back once more: the sheet's own entry is gone, so it closes.
  systemBackTo({ page: 'workspaces' })
  expect(closed).toEqual([true])
})
