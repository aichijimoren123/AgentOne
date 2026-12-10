import { afterEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import type { Project, Session } from '@/types'
import { Composer } from './Composer'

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
  createdAt: 1,
  updatedAt: 2,
  wakeEnabled: true,
  approvalMode: 'ask',
  lastWakeAt: null,
  runKind: null,
}

const realMatchMedia = window.matchMedia

/** A phone: narrow and coarse, so the composer is the pill and nothing autofocuses it. */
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

function renderComposer(overrides: Partial<ChatContextValue> = {}) {
  installPhone()
  const sendMessage = mock(async () => {})
  const chat = {
    projects: [project],
    newChatProject: project,
    activeSessionId: 's1',
    activeSession: session,
    messages: [],
    isWorking: false,
    models: [{ id: 'm1', name: 'Model One', provider: 'p', images: true }],
    modelsLoaded: true,
    model: 'm1',
    setModel: () => {},
    thinkingLevel: 'off',
    setThinkingLevel: () => {},
    approvalMode: 'ask',
    setApprovalMode: async () => {},
    sendMessage,
    stop: async () => {},
    compact: async () => {},
    startNewChat: () => {},
    ...overrides,
  } as unknown as ChatContextValue
  const view = render(
    <TooltipProvider>
      <ChatContext.Provider value={chat}>
        <Composer />
      </ChatContext.Provider>
    </TooltipProvider>,
  )
  return { ...view, sendMessage }
}

async function wait(ms: number) {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms))
  })
}

afterEach(() => {
  cleanup()
  window.matchMedia = realMatchMedia
})

function frame() {
  return document.querySelector('[data-phone-composer]') as HTMLElement
}

test('in a thread the phone composer rests as one pill row, with project and pickers shut', () => {
  renderComposer()
  expect(frame().dataset.expanded).toBe('false')
  expect(frame().getAttribute('data-slot')).toBe('composer-frame')
  // The radius is half the pill in both states, so nothing animates it.
  expect(frame().className).toContain('rounded-[27px]')
  expect(frame().className).not.toContain('border-radius')
  const shut = [...frame().querySelectorAll('[inert]')]
  expect(shut).toHaveLength(2)
  expect(shut[0]?.textContent).toContain('App')
  expect(shut[1]?.querySelector('[data-slot="composer-toolbar"]')).toBeTruthy()
  // The middle row: +, the message, and send are always there.
  expect(screen.getByRole('button', { name: 'Attach images or run a command' })).toBeTruthy()
  expect(screen.getByRole('combobox', { name: 'Message' }).getAttribute('placeholder')).toBe('Follow up…')
  expect(screen.getByRole('button', { name: 'Send message' })).toBeTruthy()
})

test('focusing the message opens the card in place, and an empty card closes when focus leaves', async () => {
  renderComposer()
  const message = screen.getByRole('combobox', { name: 'Message' })
  fireEvent.focus(message)
  expect(frame().dataset.expanded).toBe('true')
  expect(frame().querySelectorAll('[inert]')).toHaveLength(0)

  fireEvent.blur(message)
  await wait(200)
  expect(frame().dataset.expanded).toBe('false')
})

test('a draft keeps the card open after focus leaves, and a press inside does not close it', async () => {
  renderComposer()
  const message = screen.getByRole('combobox', { name: 'Message' })
  fireEvent.focus(message)
  fireEvent.change(message, { target: { value: 'Hello' } })
  fireEvent.blur(message)
  await wait(200)
  expect(frame().dataset.expanded).toBe('true')

  fireEvent.change(message, { target: { value: '' } })
  fireEvent.pointerDown(frame())
  fireEvent.blur(message)
  await wait(200)
  expect(frame().dataset.expanded).toBe('true')
})

test('a new chat keeps the card open, with the project switcher showing', () => {
  renderComposer({ activeSessionId: null, activeSession: null } as Partial<ChatContextValue>)
  expect(frame().dataset.expanded).toBe('true')
  expect(screen.getByRole('combobox', { name: 'Message' }).getAttribute('placeholder')).toBe(
    'Ask, plan, or build something',
  )
})
