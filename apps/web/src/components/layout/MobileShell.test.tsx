import { afterEach, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { PHONE_SESSION_PREFS_KEY } from '@/components/mobile/phone-session-prefs'
import { TooltipProvider } from '@/components/ui/tooltip'
import { AuthContext, type AuthContextValue } from '@/state/auth-context'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Me, Project, Session, Terminal } from '@/types'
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

function renderShell(options?: { sessions?: Session[]; model?: string | null }) {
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
    activeSessionId: null,
    activeSession: null,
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
    models: [],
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
  }

  const view = render(
    <TooltipProvider>
      <AuthContext.Provider value={auth}>
        <TerminalContext.Provider value={terminals}>
          <ChatContext.Provider value={chat}>
            <MobileShell
              searchOpen={false}
              onSearchOpenChange={() => {}}
              panelOpen={false}
              onPanelOpenChange={() => {}}
            />
          </ChatContext.Provider>
        </TerminalContext.Provider>
      </AuthContext.Provider>
    </TooltipProvider>,
  )
  return { ...view, openSession, startNewChat, sendMessage }
}

afterEach(() => {
  cleanup()
  window.history.pushState(null, '', '/')
  localStorage.removeItem(PHONE_SESSION_PREFS_KEY)
})

function sidebarElement() {
  const sidebar = document.querySelector('[data-phone-sidebar]')
  if (!(sidebar instanceof HTMLElement)) throw new Error('missing phone sidebar')
  return sidebar
}

test('a host opens its sidebar, a session closes it, and Back returns to the host list', async () => {
  window.history.pushState(null, '', '/#/hosts/host-1')
  const { openSession } = renderShell()
  const sidebar = sidebarElement()

  expect(sidebar.getAttribute('data-open')).toBe('true')
  expect(sidebar.querySelector('aside')?.className).toContain('w-[80%]')
  expect(sidebar.querySelector('aside')?.className).toContain('bg-[#fcfcfc]')
  expect(within(sidebar).getByRole('button', { name: 'Close sidebar' }).className).toContain('w-[20%]')
  const hostName = screen.getByRole('heading', { name: 'Studio Mac' })
  expect(hostName.className.split(/\s+/)).toContain('text-[17px]')
  expect(hostName.className.split(/\s+/)).toContain('font-normal')
  expect(hostName.className.split(/\s+/)).not.toContain('font-medium')
  expect(hostName.className.split(/\s+/)).not.toContain('font-bold')
  expect(screen.queryByRole('heading', { name: 'Workspaces' })).toBeNull()
  expect(screen.queryByRole('heading', { name: 'Projects' })).toBeNull()
  expect(screen.queryByText('In Review')).toBeNull()
  expect(screen.getByRole('heading', { name: 'App' }).textContent).toBe('App')
  expect(screen.queryByRole('button', { name: 'Customize' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Plan, ask, build...' })).toBeNull()
  const row = within(sidebar).getByRole('button', { name: 'Fix the login' })
  expect(row.className.split(/\s+/)).toContain('h-[48px]')
  expect(row.closest('[data-status]')?.getAttribute('data-status')).toBe('settled')
  expect(document.querySelector('[data-mobile-screen="host"]')).toBeTruthy()

  const pencil = within(sidebar).getByRole('button', { name: 'New chat' })
  const circle = pencil.querySelector('span')
  expect(circle?.className).toContain('rounded-full')
  expect(circle?.className).toContain('border')
  expect(circle?.className).toContain('bg-[#fcfcfc]')
  expect(circle?.className).not.toContain('bg-accent-blue')

  fireEvent.click(row)
  expect(openSession).toHaveBeenCalledWith('s1')
  expect(window.location.hash).toBe('#/hosts/host-1/w/p1/s/s1')
  expect(sidebarElement().getAttribute('data-open')).toBe('false')
  expect(document.querySelector('[data-mobile-screen="thread"]')).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Open sidebar' }))
  expect(sidebarElement().getAttribute('data-open')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Close sidebar' }))
  expect(sidebarElement().getAttribute('data-open')).toBe('false')

  fireEvent.click(screen.getByRole('button', { name: 'Open sidebar' }))
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(window.location.hash).toBe('')
})

test('the list composer is gone and new chat opens the conversation composer', async () => {
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  const { startNewChat } = renderShell({ model: 'm1' })
  expect(screen.queryByRole('button', { name: 'Plan, ask, build...' })).toBeNull()
  expect(document.querySelector('[data-phone-composer]')).toBeNull()
  expect(document.querySelector('[data-phone-composer-card]')).toBeNull()

  fireEvent.click(within(sidebarElement()).getByRole('button', { name: 'New chat' }))
  expect(startNewChat).toHaveBeenCalledTimes(1)
  expect(window.location.hash).toBe('#/hosts/host-1/new')
  expect(sidebarElement().getAttribute('data-open')).toBe('false')
  expect(document.querySelector('[data-phone-composer]')).toBeNull()
  expect(screen.getByLabelText('Message')).toBeTruthy()
  expect(document.querySelector('[data-slot="composer-input"]')).toBeTruthy()
})

test('search filters this host by title and opens the matching session', async () => {
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  const other: Session = { ...session, id: 's2', title: 'Write the docs' }
  const { openSession } = renderShell({ sessions: [session, other] })

  fireEvent.click(screen.getByRole('button', { name: 'Search' }))
  const dialog = await screen.findByRole('dialog', { name: 'Search' })
  const field = within(dialog).getByRole('searchbox', { name: 'Search sessions' })
  fireEvent.change(field, { target: { value: 'App' } })
  expect(within(dialog).getByRole('button', { name: /Fix the login/ })).toBeTruthy()
  expect(within(dialog).getByRole('button', { name: /Write the docs/ })).toBeTruthy()
  fireEvent.change(field, { target: { value: 'docs' } })
  expect(within(dialog).queryByRole('button', { name: /Fix the login/ })).toBeNull()
  fireEvent.click(within(dialog).getByRole('button', { name: /Write the docs/ }))
  expect(openSession).toHaveBeenCalledWith('s2')
  expect(window.location.hash).toBe('#/hosts/host-1/w/p1/s/s2')
})

test('sessions are grouped under their workspace as plain titles', () => {
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  const working: Session = {
    ...session,
    id: 's2',
    title: 'Running now',
    status: 'working',
    updatedAt: session.updatedAt + 1_000,
  }
  const otherProject: Session = {
    ...session,
    id: 's3',
    projectId: 'p2',
    projectName: 'Web',
    title: 'Older elsewhere',
    updatedAt: session.updatedAt - 1_000,
  }
  renderShell({ sessions: [session, working, otherProject] })
  const sidebar = sidebarElement()
  const text = sidebar.textContent ?? ''
  expect(text.indexOf('App')).toBeLessThan(text.indexOf('Running now'))
  expect(text.indexOf('Running now')).toBeLessThan(text.indexOf('Fix the login'))
  expect(text.indexOf('Web')).toBeGreaterThan(text.indexOf('Fix the login'))
  expect(screen.queryByRole('button', { name: 'Customize' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Working' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Settled' })).toBeNull()
  expect(within(sidebar).getByRole('button', { name: 'Fix the login' }).textContent).toBe('Fix the login')
  expect(within(sidebar).getByRole('heading', { name: 'App' }).textContent).toBe('App')
  expect(within(sidebar).getByRole('heading', { name: 'Web' }).textContent).toBe('Web')
  expect(sidebar.querySelector('[data-status="working"] .bg-accent-blue')).toBeNull()
})

test('add workspace on the phone sidebar opens a bottom sheet', async () => {
  window.history.pushState(null, '', '/#/hosts/host-1')
  renderShell()
  fireEvent.click(screen.getByRole('button', { name: 'Add Workspace' }))
  const dialog = await screen.findByRole('dialog', { name: 'Add Workspace' })
  expect(dialog.getAttribute('data-phone-sheet')).toBe('Add Workspace')
  expect(within(dialog).getByLabelText('Folder')).toBeTruthy()
  expect(within(dialog).getByLabelText('Name')).toBeTruthy()
  expect(screen.queryByRole('dialog', { name: 'New project' })).toBeNull()
})

test('back on a deep-linked host screen replaces the URL with the host list', () => {
  window.history.pushState(null, '', '/#/hosts/host-1/w/p1')
  renderShell()
  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(window.location.hash).toBe('')
})
