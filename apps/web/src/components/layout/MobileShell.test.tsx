import { afterEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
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

function renderShell() {
  const openSession = mock(() => {})
  const startNewChat = mock(() => {})
  const chat = {
    projects: [project],
    newChatProject: project,
    setNewChatProject: () => {},
    addProject: async () => project,
    sessions: [session],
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
    model: null,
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
    sendMessage: async () => {},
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
  return { ...view, openSession, startNewChat }
}

afterEach(() => {
  cleanup()
  window.history.pushState(null, '', '/')
})

test('the projects page is a full page, and a new chat pushes one that Back pops', async () => {
  window.history.pushState(null, '', '/#/hosts/host-1')
  const { startNewChat } = renderShell()

  expect(screen.getByRole('heading', { name: 'Projects' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Workspaces' })).toBeTruthy()
  expect(screen.getByText('App')).toBeTruthy()
  expect(screen.getByRole('button', { name: 'New Project' })).toBeTruthy()
  expect(screen.getByText('Add Workspace')).toBeTruthy()
  const composer = screen.getByRole('button', { name: 'Plan, ask, build...' })
  expect(composer.tagName).toBe('BUTTON')
  expect(composer.className).toContain('border-[#e3e3e3]')
  expect(composer.className).toContain('bg-white')
  expect(composer.className).not.toContain('shadow-')
  expect(document.querySelector('[data-mobile-screen="list"]')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Open sidebar' })).toBeNull()
  expect(screen.queryByRole('button', { name: 'Back' })).toBeNull()

  fireEvent.click(composer)

  expect(startNewChat).toHaveBeenCalled()
  expect(window.location.hash).toBe('#/hosts/host-1/new')
  expect(await screen.findByRole('button', { name: 'Back' })).toBeTruthy()
  expect(screen.queryByRole('heading', { name: 'Workspaces' })).toBeNull()
  expect(document.querySelector('[data-new-chat-bar]')).toBeNull()
  expect(document.querySelector('[data-mobile-screen="thread"]')).toBeTruthy()

  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    // happy-dom applies history.back() immediately and does not emit hashchange/popstate.
    if (window.location.hash === '#/hosts/host-1') window.dispatchEvent(new HashChangeEvent('hashchange'))
  })
  expect(await screen.findByRole('heading', { name: 'Workspaces' })).toBeTruthy()
  expect(window.location.hash).toBe('#/hosts/host-1')
  expect(document.querySelector('[data-mobile-screen="list"]')).toBeTruthy()
})

test('the projects composer is a button that starts a new chat', () => {
  window.history.pushState(null, '', '/#/hosts/host-1')
  const { startNewChat } = renderShell()
  const bar = screen.getByRole('button', { name: 'Plan, ask, build...' })
  expect(bar.tagName).toBe('BUTTON')
  fireEvent.click(bar)
  expect(startNewChat).toHaveBeenCalledTimes(1)
  expect(window.location.hash).toBe('#/hosts/host-1/new')
})
