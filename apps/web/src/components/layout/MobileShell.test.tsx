import { afterEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { PHONE_SESSION_PREFS_KEY } from '@/components/mobile/phone-session-prefs'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Me, Project, Session, Terminal } from '@/types'
import { useComposerDrafts } from '@/state/composer-draft-store'
import { useSettingsSheet } from '@/state/settings-sheet'
import { useRuntimes } from '@/state/runtimes'
import { MobileShell } from './MobileShell'

const project: Project = {
  id: 'p1',
  name: 'App',
  slug: 'app',
  workspacePath: '/work/app',
  createdAt: 1,
  branch: 'main',
}

const session: Session = {
  id: 's1',
  projectId: 'p1',
  projectName: 'App',
  projectSlug: 'app',
  workspacePath: '/work/app',
  title: 'Fix the login',
  status: 'settled',
  createdAt: 1_700_000_000_000,
  updatedAt: 1_700_000_100_000,
  wakeEnabled: true,
  approvalMode: 'ask',
  lastWakeAt: null,
  runKind: null,
}

const host: Terminal = {
  id: 'host-1',
  label: 'Studio Mac',
  platform: 'darwin',
  version: '0.9.1',
  createdAt: 1,
  lastSeenAt: 1,
  online: true,
}

const me: Me = {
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
  device: { id: 'device-1', label: 'Phone', pairedAt: 1, lastSeenAt: null },
  version: '0.9.1',
  local: false,
  mode: 'hub',
}

function renderShell(options?: {
  sessions?: Session[]
  model?: string | null
  models?: ChatContextValue['models']
  panelOpen?: boolean
  onPanelOpenChange?: (open: boolean) => void
  /** The chat on screen; none by default. */
  activeSession?: Session | null
}) {
  const openSession = mock(() => {})
  const startNewChat = mock(() => {})
  const sendMessage = mock(async () => {})
  const chat = {
    projects: [project],
    newChatProject: project,
    setNewChatProject: () => {},
    addProject: async () => project,
    sessions: options?.sessions ?? [session],
    sessionsLoaded: true,
    activeSessionId: options?.activeSession?.id ?? null,
    activeSession: options?.activeSession ?? null,
    messages: [],
    messagesLoaded: true,
    hasOlder: false,
    loadingOlder: false,
    loadOlder: async () => {},
    expandMessage: async () => {},
    pendingToolCall: null,
    isStreaming: false,
    isWorking: false,
    unreadIds: new Set<string>(),
    models: options?.models ?? [],
    allModels: [],
    defaultModel: null,
    allEnabled: true,
    modelsLoaded: true,
    refreshModels: async () => {},
    model: options?.model === undefined ? null : options.model,
    setModel: () => {},
    thinkingLevel: 'off',
    setThinkingLevel: () => {},
    approvalMode: 'ask',
    setApprovalMode: async () => {},
    startNewChat,
    openSession,
    renameSession: async () => {},
    deleteSession: async () => {},
    setSessionWake: async () => {},
    sendMessage,
    decideToolCall: async () => {},
    stop: async () => {},
    compact: async () => {},
    notice: null,
    dismissNotice: () => {},
  } as ChatContextValue

  const terminals: TerminalContextValue = {
    hub: true,
    terminals: [host],
    current: host,
    requestedId: host.id,
    profile: null,
    select: () => {},
    refresh: async () => {},
    subscribeHub: () => () => {},
  }

  const auth: AuthContextValue = {
    status: 'ready',
    me,
    registrationOpen: false,
    hubMode: true,
    login: async () => {},
    register: async () => {},
    retry: () => {},
    logout: async () => {},
    setDisplayName: async () => {},
  }

  const view = render(
    <TooltipProvider>
      <AuthContext.Provider value={auth}>
        <TerminalContext.Provider value={terminals}>
          <ChatContext.Provider value={chat}>
            <MobileShell
              searchOpen={false}
              onSearchOpenChange={() => {}}
              panelOpen={options?.panelOpen ?? false}
              onPanelOpenChange={options?.onPanelOpenChange ?? (() => {})}
            />
          </ChatContext.Provider>
        </TerminalContext.Provider>
      </AuthContext.Provider>
    </TooltipProvider>,
  )
  return { ...view, openSession, startNewChat, sendMessage }
}

const realMatchMedia = window.matchMedia

/** A phone-wide screen: the list pages' composer is the phone one. */
function installPhone() {
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes('max-width: 767px') || query.includes('coarse') || query.includes('hover: none'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

afterEach(() => {
  cleanup()
  window.matchMedia = realMatchMedia
  useComposerDrafts.getState().resetAll()
  useRuntimes.setState({ runtimes: [], chosen: 'pi' })
  localStorage.removeItem('agent-desk.runtime')
  window.history.pushState(null, '', '/')
  localStorage.removeItem(PHONE_SESSION_PREFS_KEY)
})

test('a host opens workspaces, a workspace opens its sessions, and Back walks back up', async () => {
  installPhone()
  window.history.pushState(null, '', '/#/hosts/host-1')
  const { openSession } = renderShell()

  expect(screen.getByRole('heading', { name: 'Workspaces' })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: 'Projects' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()
  expect(screen.queryByText('In Review')).toBeNull()
  expect(screen.getByRole('button', { name: 'Add Workspace' })).toBeTruthy()
  const workspace = screen.getByRole('button', { name: /App/ })
  expect(workspace.textContent).toContain('1')
  expect(document.querySelector('[data-mobile-screen="workspaces"]')).toBeTruthy()

  fireEvent.click(workspace)
  expect(window.location.hash).toBe('#/hosts/host-1/w/p1')
  const title = await screen.findByRole('heading', { name: 'App' })
  expect(title.className.split(/\s+/)).toContain('font-medium')
  expect(title.className.split(/\s+/)).not.toContain('font-semibold')
  expect(screen.queryByRole('heading', { name: 'Workspaces' })).toBeNull()
  expect(screen.queryByRole('group', { name: 'Filter chats by agent' })).toBeNull()
  const row = screen.getByRole('button', { name: /Fix the login/ })
  expect(row.closest('[data-status]')?.getAttribute('data-status')).toBe('settled')
  expect(document.querySelector('[data-mobile-screen="sessions"]')).toBeTruthy()

  fireEvent.click(row)
  expect(openSession).toHaveBeenCalledWith('s1')
  expect(window.location.hash).toBe('#/hosts/host-1/w/p1/s/s1')
  expect(document.querySelector('[data-mobile-screen="thread"]')).toBeTruthy()

  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    // happy-dom applies history.back() immediately and does not emit hashchange/popstate.
    if (window.location.hash === '#/hosts/host-1/w/p1') window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(await screen.findByRole('heading', { name: 'App' })).toBeTruthy()

  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    if (window.location.hash === '#/hosts/host-1') window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(await screen.findByRole('heading', { name: 'Workspaces' })).toBeTruthy()
  expect(window.location.hash).toBe('#/hosts/host-1')
})

test('workspace search filters in place and stays separate from the new chat draft', () => {
  installPhone()
  window.history.pushState(null, '', '/#/hosts/host-1')
  const { startNewChat, sendMessage } = renderShell({ model: 'm1' })
  const search = screen.getByRole('searchbox', { name: 'Search workspaces' })
  const depth = history.length
  fireEvent.change(search, { target: { value: 'other' } })
  expect(screen.getByText('No matching workspaces')).toBeTruthy()
  expect(screen.queryByText(project.name)).toBeNull()
  fireEvent.change(search, { target: { value: ' APP ' } })
  expect(screen.getByText(project.name)).toBeTruthy()
  fireEvent.keyDown(search, { key: 'Enter' })
  expect(startNewChat).not.toHaveBeenCalled()
  expect(sendMessage).not.toHaveBeenCalled()
  expect(history.length).toBe(depth)
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('')
  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'draft' } })
  systemBackTo(null)
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe(' APP ')
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('draft')
})

test('workspace search spans agents without changing New Chat or adding a Back step', () => {
  installPhone()
  // An entry from the old list must not keep an invisible agent filter.
  const entry = { mobileStack: 'sessions', agentFilter: 'codex' }
  window.history.pushState(entry, '', '/#/hosts/host-1/w/p1')
  const supports = { fork: false, compact: false, wake: false, commands: false, sideChat: false }
  const agent = { available: true, version: null, reason: null, supports }
  useRuntimes.setState({
    runtimes: [
      { ...agent, id: 'pi', name: 'pi' },
      { ...agent, id: 'codex', name: 'Codex' },
    ],
  })
  const codex = { ...session, id: 's2', runtime: 'codex' as const, title: 'Check the queue' }
  renderShell({ sessions: [session, codex, { ...codex, id: 's3', projectId: 'other', title: 'Elsewhere' }] })
  expect(screen.queryByRole('group', { name: 'Filter chats by agent' })).toBeNull()
  const field = screen.getByRole('searchbox', { name: 'Search sessions' })
  const list = screen.getByRole('region', { name: 'Settled' }).parentElement!
  const depth = history.length
  expect(screen.getByText('2 chats')).toBeTruthy()
  expect(screen.getByText(session.title)).toBeTruthy()
  expect(screen.getByText(codex.title)).toBeTruthy()
  expect(screen.queryByText('Elsewhere')).toBeNull()
  list.scrollTop = 120
  fireEvent.change(field, { target: { value: 'login' } })
  expect(screen.getByText(session.title)).toBeTruthy()
  expect(screen.queryByText(codex.title)).toBeNull()
  expect(list.scrollTop).toBe(0)
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(list.scrollTop).toBe(120)
  fireEvent.change(field, { target: { value: 'queue' } })
  expect(screen.queryByText(session.title)).toBeNull()
  expect(screen.getByText(codex.title)).toBeTruthy()
  expect(screen.getByText('1 chat')).toBeTruthy()
  expect(history.length).toBe(depth)
  expect(useRuntimes.getState().chosen).toBe('pi')
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  expect(screen.getByLabelText('Agent: Default')).toBeTruthy()
  systemBackTo({ ...entry, sessionSearch: 'queue', sessionOffset: 120 })
  const restored = screen.getByRole('searchbox', { name: 'Search sessions' })
  expect((restored as HTMLInputElement).value).toBe('queue')
  fireEvent.change(restored, { target: { value: 'the' } })
  expect(screen.getByText(codex.title)).toBeTruthy()
  expect(screen.getByText(session.title)).toBeTruthy()
  expect(screen.getByText('2 chats')).toBeTruthy()
  useRuntimes.setState({ chosen: 'codex' })
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  expect(screen.getByLabelText('Agent: Codex')).toBeTruthy()
})

test('the session-list composer expands in place into one card and sends from there', async () => {
  installPhone()
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  const { startNewChat, sendMessage } = renderShell({ model: 'm1' })
  const bar = screen.getByRole('button', { name: 'New chat' })
  const shell = screen.getByRole('searchbox').closest('[data-list-search]')
  expect(bar.tagName).toBe('BUTTON')
  // Same surface as the chat page: the pill's radius is half its 50px height, not rounded-full.
  expect(shell?.className).toContain('rounded-[25px]')
  expect(shell?.className).toContain('phone-composer-glass')
  expect(shell?.className).toContain('border')
  expect(shell?.className).not.toContain('shadow-')

  fireEvent.click(bar)
  expect(startNewChat).toHaveBeenCalledTimes(1)
  expect(window.location.hash).toBe('#/hosts/host-1/w/p1')
  expect(document.querySelector('[data-new-chat-bar]')).toBeNull()
  expect(document.querySelectorAll('[data-phone-composer-card]')).toHaveLength(1)
  expect(document.querySelector('[data-slot="composer-frame"]')).toBeNull()
  expect(document.querySelector('[data-slot="composer-context"]')).toBeNull()
  expect(document.querySelector('[data-phone-composer-backdrop]')).toBeTruthy()
  expect(screen.getByLabelText('Message')).toBeTruthy()
  // Permissions are a row in the composer's model sheet, not a control on the composer itself.
  expect(screen.queryByRole('button', { name: /Permissions/ })).toBeNull()
  expect(screen.getByRole('heading', { name: 'App' })).toBeTruthy()

  fireEvent.change(screen.getByLabelText('Message'), { target: { value: 'Hello' } })
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  })
  expect(sendMessage).toHaveBeenCalledWith('Hello', [], undefined)
  expect(window.location.hash).toBe('#/hosts/host-1/w/p1')

  fireEvent.click(screen.getByRole('button', { name: 'Close composer' }))
  expect(screen.getByRole('button', { name: 'New chat' })).toBeTruthy()
  expect(document.querySelector('[data-phone-composer-card]')).toBeNull()
})

const imageModel = [{ id: 'm1', name: 'Model One', provider: 'p', images: true }]

/** Photos is a row in the "+" sheet now, the same as on the chat page. */
function pickPhotos() {
  fireEvent.click(screen.getByRole('button', { name: 'Add photos, skills, and more' }))
  fireEvent.click(screen.getByRole('button', { name: /^Photos/ }))
}

function chooseImage() {
  const input = document.querySelector<HTMLInputElement>('input[type="file"][name="images"]')!
  const file = new File(['GIF89a'], 'shot.gif', { type: 'image/gif' })
  Object.defineProperty(input, 'files', { configurable: true, value: [file] })
  fireEvent.change(input)
}

test('the session-list composer’s + opens the card from the shut row, so the chosen images show', async () => {
  installPhone()
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  const { startNewChat } = renderShell({ model: 'm1', models: imageModel })
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  const input = document.querySelector<HTMLInputElement>('input[type="file"][name="images"]')!
  const picked = mock(() => {})
  input.click = picked

  pickPhotos()
  expect(picked).toHaveBeenCalledTimes(1)
  expect(startNewChat).toHaveBeenCalledTimes(1)
  expect(document.querySelector('[data-phone-composer-card]')).toBeTruthy()

  await act(async () => chooseImage())
  expect(document.querySelector('[data-phone-composer-card]')).toBeTruthy()
  expect(screen.getByRole('button', { name: /Remove shot\.gif/ })).toBeTruthy()
})

test('a stray click on the dimmed list as the photo picker closes keeps the card open', async () => {
  installPhone()
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  renderShell({ model: 'm1', models: imageModel })
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  const input = document.querySelector<HTMLInputElement>('input[type="file"][name="images"]')!
  input.click = () => {}
  pickPhotos()

  // While the picker is up, and just after it closes, a click that lands on the page does not shut it.
  const page = () => document.querySelector<HTMLElement>('[data-phone-composer-backdrop]')!
  fireEvent.click(page())
  expect(document.querySelector('[data-phone-composer-card]')).toBeTruthy()
  await act(async () => chooseImage())
  fireEvent.click(page())
  expect(document.querySelector('[data-phone-composer-card]')).toBeTruthy()

  // Close still shuts it.
  await act(async () => new Promise((resolve) => setTimeout(resolve, 650)))
  fireEvent.click(screen.getByRole('button', { name: 'Close composer' }))
  expect(document.querySelector('[data-phone-composer-card]')).toBeNull()
})

test('a real press on the backdrop shuts the card even when the picker never reported back', () => {
  installPhone()
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  renderShell({ model: 'm1', models: imageModel })
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  const input = document.querySelector<HTMLInputElement>('input[type="file"][name="images"]')!
  input.click = () => {}
  pickPhotos()

  const backdrop = screen.getByRole('button', { name: 'Close composer' })
  fireEvent.pointerDown(backdrop)
  fireEvent.click(backdrop)
  expect(document.querySelector('[data-phone-composer-card]')).toBeNull()
})

test('tapping the open card outside the field still focuses the message', () => {
  installPhone()
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  renderShell({ model: 'm1' })
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  const message = screen.getByLabelText('Message')
  const card = document.querySelector<HTMLElement>('[data-phone-composer-card]')!

  for (const target of [
    card,
    card.querySelector<HTMLElement>('[data-slot="composer-toolbar"]')!,
    card.querySelector<HTMLElement>('[data-slot="composer-toolbar"] > [data-focus-text]')!,
  ]) {
    message.blur()
    expect(document.activeElement).not.toBe(message)
    fireEvent.click(target)
    expect(document.activeElement).toBe(message)
  }
})

/** The browser's Back to an entry: the state below, then popstate (happy-dom's history.back() does neither). */
function systemBackTo(state: Record<string, unknown> | null) {
  act(() => {
    window.history.replaceState(state, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  })
}

test('New Chat opens over the list with the keyboard’s field focused, and the system Back closes it with the draft kept', () => {
  installPhone()
  window.history.pushState({ mobileStack: 'sessions' }, '', '/#/hosts/host-1/w/p1')
  renderShell({ model: 'm1' })
  // Shut, the page's parts are not in the list at all.
  expect(screen.queryByText('What should we work on?')).toBeNull()
  expect(screen.queryByLabelText('Message')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  const field = screen.getByLabelText('Message')
  expect(document.activeElement).toBe(field)
  expect(screen.getByRole('heading', { name: /^Good (morning|afternoon|evening)$/ })).toBeTruthy()
  const place = document.querySelector<HTMLElement>('[data-slot="new-chat-place"]')!
  // The computer is in the page's top bar, right after Close; the row above the composer is the project's.
  expect(within(place).queryByText('Studio Mac')).toBeNull()
  expect(screen.getByRole('button', { name: 'Close composer' }).nextElementSibling?.textContent).toBe('Studio Mac')
  expect(within(place).getByRole('button', { name: 'App' })).toBeTruthy()
  expect(window.history.state).toEqual({ mobileStack: 'sessions', newChat: 1 })

  fireEvent.change(field!, { target: { value: 'Half a thought' } })
  systemBackTo({ mobileStack: 'sessions' })
  expect(document.querySelector('[data-phone-composer-card]')).toBeNull()
  expect(document.activeElement).not.toBe(field)
  const trigger = screen.getByRole('button', { name: 'New chat' })
  expect(document.activeElement).toBe(trigger)
  fireEvent.click(trigger)
  expect((screen.getByLabelText('Message') as HTMLTextAreaElement).value).toBe('Half a thought')
})

test('+ on the list opens New Chat under its sheet, so Back closes the sheet first', () => {
  installPhone()
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  renderShell({ model: 'm1' })
  fireEvent.click(screen.getByRole('button', { name: 'New chat' }))
  fireEvent.click(screen.getByRole('button', { name: 'Add photos, skills, and more' }))
  expect(screen.getByRole('dialog', { name: 'Context' })).toBeTruthy()
  expect(window.history.state).toEqual({ newChat: 1, contextSheet: 1 })
  systemBackTo({ newChat: 1 })
  expect(document.querySelector('[data-phone-composer-card]')).toBeTruthy()
  systemBackTo(null)
  expect(document.querySelector('[data-phone-composer-card]')).toBeNull()
})

test('#/new is the same New Chat page: Close, the greeting, and the composer open at the bottom', () => {
  installPhone()
  window.history.pushState({ mobileStack: 'thread' }, '', '/#/hosts/host-1/new')
  renderShell({ model: 'm1' })
  expect(screen.getByRole('button', { name: 'Close composer' })).toBeTruthy()
  expect(document.querySelector('[data-phone-chat-bar]')).toBeNull()
  expect(screen.getByText('What should we work on?')).toBeTruthy()
  expect(document.querySelector('[data-phone-composer]')?.getAttribute('data-expanded')).toBe('true')
  expect(screen.getByRole('button', { name: 'Close composer' }).nextElementSibling?.textContent).toBe('Studio Mac')
})

test('search filters this host by title and opens the matching session', async () => {
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  const other: Session = { ...session, id: 's2', title: 'Write the docs' }
  const { openSession } = renderShell({ sessions: [session, other] })

  const field = screen.getByRole('searchbox', { name: 'Search sessions' })
  expect(screen.queryByRole('dialog')).toBeNull()
  expect(screen.queryByLabelText('Send message')).toBeNull()
  expect(screen.queryByLabelText('Add photos, skills, and more')).toBeNull()
  fireEvent.change(field, { target: { value: 'not found' } })
  expect(screen.getByText('No matching sessions')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Clear search' }))
  expect(document.activeElement).toBe(field)
  expect(screen.getByText('Fix the login')).toBeTruthy()
  fireEvent.change(field, { target: { value: 'docs' } })
  expect(screen.queryByRole('button', { name: /Fix the login/ })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: /Write the docs/ }))
  expect(openSession).toHaveBeenCalledWith('s2')
  expect(window.location.hash).toBe('#/hosts/host-1/w/p1/s/s2')
})

test('customize groups by status, hides row details, and remembers the choice', async () => {
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  const working: Session = {
    ...session,
    id: 's2',
    title: 'Running now',
    status: 'working',
    updatedAt: session.updatedAt + 1_000,
  }
  const view = renderShell({ sessions: [session, working] })
  const page = document.querySelector('[data-phone-screen="sessions"]')
  const text = page?.textContent ?? ''
  expect(text.indexOf('Working')).toBeLessThan(text.indexOf('Settled'))
  expect(text.indexOf('Running now')).toBeLessThan(text.indexOf('Fix the login'))
  expect(page?.querySelector('[data-status="working"] .bg-accent-blue')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Customize' }))
  const dialog = await screen.findByRole('dialog', { name: 'Customize' })
  expect(within(dialog).queryByText('Git')).toBeNull()
  expect(within(dialog).queryByText('Runtime')).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: /Group by/ }))
  fireEvent.click(within(dialog).getByRole('radio', { name: /None/ }))
  fireEvent.click(within(dialog).getByRole('switch', { name: 'Workspace' }))
  fireEvent.click(within(dialog).getByRole('switch', { name: 'Updated time' }))
  fireEvent.click(within(dialog).getByRole('button', { name: 'Close' }))

  expect(screen.queryByRole('button', { name: 'Settled' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Working' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Fix the login' }).textContent).toBe('Fix the login')

  view.unmount()
  renderShell({ sessions: [session, working] })
  expect(screen.queryByRole('button', { name: 'Settled' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Fix the login' }).textContent).toBe('Fix the login')
})

test('each phone stack page is one full-screen transition layer', () => {
  installPhone()
  window.history.pushState(null, '', '/#/hosts/host-1')
  renderShell()

  const page = document.querySelector('[data-phone-page]') as HTMLElement
  const workspaces = document.querySelector('[data-mobile-screen="workspaces"]') as HTMLElement
  expect(page.style.viewTransitionName).toBe('phone-page')
  expect(workspaces.parentElement).toBe(page)
  expect(workspaces.style.viewTransitionName ?? '').toBe('')

  fireEvent.click(screen.getByRole('button', { name: /App/ }))
  const sessions = document.querySelector('[data-mobile-screen="sessions"]') as HTMLElement
  expect(sessions.parentElement).toBe(document.querySelector('[data-phone-page]'))
  expect((document.querySelector('[data-phone-page]') as HTMLElement).style.viewTransitionName).toBe('phone-page')
})

test('back on a deep-linked session list replaces the URL with the workspaces page', () => {
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  renderShell()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(window.location.hash).toBe('#/hosts/host-1')
})

test('the side panel only opens over a chat, never over the workspaces or session list', () => {
  window.history.pushState(null, '', '/#/hosts/host-1')
  const onPanelOpenChange = mock((_open: boolean) => {})
  renderShell({ panelOpen: true, onPanelOpenChange })

  expect(document.querySelector('[data-mobile-screen="workspaces"]')).toBeTruthy()
  expect(screen.queryByRole('complementary', { name: 'Side panel' })).toBeNull()
  expect(onPanelOpenChange).toHaveBeenCalledWith(false)
})

test('the side panel takes a history entry, so the system Back closes it and keeps the chat', async () => {
  window.history.pushState({ mobileStack: 'thread' }, '', '/#/hosts/host-1/s/s1')
  const onPanelOpenChange = mock((_open: boolean) => {})
  renderShell({ panelOpen: true, onPanelOpenChange })

  expect(await screen.findByRole('complementary', { name: 'Side panel' })).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Back to chat' }).className).toContain('size-11')
  expect(window.history.state).toEqual({ mobileStack: 'thread', mobilePanel: true })
  expect(onPanelOpenChange).not.toHaveBeenCalled()

  act(() => {
    // What the system Back leaves behind: the chat's own entry, then popstate. happy-dom's history.back()
    // does not restore an entry pushed for the same URL, so the test puts the chat's state back itself.
    window.history.replaceState({ mobileStack: 'thread' }, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }))
  })
  expect(onPanelOpenChange).toHaveBeenCalledWith(false)
  expect(window.location.hash).toBe('#/hosts/host-1/s/s1')
})

test('the session-list composer does not animate its radius from rounded-full', () => {
  installPhone()
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  renderShell()
  const shell = screen.getByRole('searchbox').closest('[data-list-search]')
  // The outgoing dock keeps a real 25px radius, just like the original glass pill.
  expect(shell?.className).not.toContain('rounded-full')
  expect(shell?.className).toContain('rounded-[25px]')
})

test('a session row presses from separator to separator', () => {
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  renderShell()
  const button = screen.getByRole('button', { name: /^Fix the login/ })
  const separator = button.querySelector('.border-b')
  expect(button.className).not.toMatch(/\bpy-/)
  expect(separator?.className).toContain('self-stretch')
  expect(button.closest('[data-session-row]')?.className).toContain('data-popup-open:bg-foreground/12')
})

test('a native chat uses the ordinary list and search, but has no composer or destructive actions', async () => {
  installPhone()
  const external: Session = {
    ...session,
    id: 'native_other',
    title: 'Read the history',
    runtime: 'codex',
    external: true,
  }
  window.history.pushState({ mobileStack: 'sessions' }, '', '/#/hosts/host-1/w/p1')
  const view = renderShell({ sessions: [session, external] })
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'history' } })
  expect(screen.getByText('1 chat')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /Read the history Codex · Read-only/ }))
  expect(view.openSession).toHaveBeenCalledWith(external.id)
  view.unmount()
  renderShell({ sessions: [session, external], activeSession: external })
  expect(screen.getByText('Codex · Read-only')).toBeTruthy()
  expect(screen.queryByLabelText('Message')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'More' }))
  expect(await screen.findByRole('menuitem', { name: 'View details' })).toBeTruthy()
  expect(screen.queryByRole('menuitem', { name: 'Delete chat' })).toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: 'View details' }))
  const details = await screen.findByRole('dialog', { name: 'Details' })
  expect(within(details).queryByRole('button', { name: 'Rename' })).toBeNull()
})

test('the chat page bar has circular Back and More, and More opens New chat and Tools', async () => {
  window.history.pushState({ mobileStack: 'thread' }, '', '/#/hosts/host-1/s/s1')
  const onPanelOpenChange = mock((_open: boolean) => {})
  renderShell({ onPanelOpenChange, activeSession: session })

  const bar = document.querySelector('[data-phone-chat-bar]')
  expect(bar).toBeTruthy()
  expect(document.querySelector('[data-phone-thread]')).toBeTruthy()
  expect(within(bar as HTMLElement).getByRole('button', { name: 'Back' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Open side panel' })).toBeNull()

  fireEvent.click(within(bar as HTMLElement).getByRole('button', { name: 'More' }))
  expect(await screen.findByRole('menuitem', { name: 'New chat' })).toBeTruthy()
  // Side Chat is one of the Tools.
  expect(screen.queryByRole('menuitem', { name: 'Side Chat' })).toBeNull()
  // Permissions are in the composer's model sheet.
  expect(screen.queryByRole('menuitem', { name: /Permissions/ })).toBeNull()
  fireEvent.click(screen.getByRole('menuitem', { name: 'Tools' }))
  expect(onPanelOpenChange).toHaveBeenCalledWith(true)
})

test('the chat page composer’s model sheet sets this chat’s permissions', async () => {
  window.history.pushState({ mobileStack: 'thread' }, '', '/#/hosts/host-1/s/s1')
  const realMatchMedia = window.matchMedia
  window.matchMedia = (query: string) =>
    ({
      matches: query.includes('max-width: 767px') || query.includes('coarse') || query.includes('hover: none'),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
  try {
    renderShell({
      activeSession: session,
      model: 'm1',
      models: [{ id: 'm1', name: 'Model One', provider: 'p', images: true }],
    })
    fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
    fireEvent.click(screen.getByRole('button', { name: /^Model: Model One/ }))
    const item = await screen.findByRole('button', { name: /^Permissions/ })
    expect(item.textContent).toContain('Ask')
    fireEvent.click(item)
    const sheet = await screen.findByRole('dialog', { name: 'Permissions' })
    expect(within(sheet).getByRole('button', { name: /Full access/ })).toBeTruthy()
  } finally {
    window.matchMedia = realMatchMedia
  }
})

test('a worktree chat’s branch and merge command are copied from its details, not from the More menu', async () => {
  window.history.pushState({ mobileStack: 'thread' }, '', '/#/hosts/host-1/s/s1')
  const writes: string[] = []
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText: async (text: string) => void writes.push(text) },
  })
  const isolated: Session = {
    ...session,
    workspacePath: '/data/worktrees/app/abcdef12',
    projectPath: '/work/app',
    worktree: { branch: 'desk/abcdef12', baseRef: 'main', baseCommit: 'abc1234', missing: false },
  }
  renderShell({ sessions: [isolated], activeSession: isolated })
  const bar = document.querySelector('[data-phone-chat-bar]') as HTMLElement

  fireEvent.click(within(bar).getByRole('button', { name: 'More' }))
  const details = await screen.findByRole('menuitem', { name: 'View details' })
  expect(screen.queryByRole('menuitem', { name: /^Copy/ })).toBeNull()
  fireEvent.click(details)
  const sheet = await screen.findByRole('dialog', { name: 'Details' })
  fireEvent.click(within(sheet).getByRole('button', { name: 'Copy branch' }))
  await act(async () => {})
  fireEvent.click(within(sheet).getByRole('button', { name: /^Copy merge command/ }))
  await act(async () => {})
  expect(writes).toEqual(['desk/abcdef12', 'cd /work/app && git merge --squash desk/abcdef12'])
})

test('the chat page More menu has no worktree copies for a chat in the project folder', async () => {
  window.history.pushState({ mobileStack: 'thread' }, '', '/#/hosts/host-1/s/s1')
  renderShell({ activeSession: session })
  const bar = document.querySelector('[data-phone-chat-bar]') as HTMLElement
  fireEvent.click(within(bar).getByRole('button', { name: 'More' }))
  await screen.findByRole('menuitem', { name: 'New chat' })
  expect(screen.queryByRole('menuitem', { name: 'Copy branch name' })).toBeNull()
})

test('the account avatar opens Settings, pushed so Back returns here', async () => {
  window.history.pushState(null, '', '/#/hosts/host-1')
  renderShell()
  fireEvent.click(screen.getByRole('button', { name: 'Settings, signed in as owner@example.com' }))
  // A sheet over the workspaces page: the page stays in the URL, and the sheet's history entry is what Back pops.
  expect(await screen.findByRole('dialog')).toBeTruthy()
  expect(window.location.hash).toBe('#/hosts/host-1')
  expect(window.history.state).toMatchObject({ settingsSheet: 1 })
  useSettingsSheet.setState({ open: false, page: 'root' })
})
