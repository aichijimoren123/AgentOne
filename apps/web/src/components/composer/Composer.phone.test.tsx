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

function message() {
  return document.querySelector('textarea[name="message"]') as HTMLTextAreaElement
}

test('in a thread the phone composer rests as one row: +, a stand-in for the message, and send', () => {
  renderComposer()
  expect(frame().dataset.expanded).toBe('false')
  expect(frame().getAttribute('data-slot')).toBe('composer-frame')
  // Shut, the radius is half the 50px pill: a real length, never rounded-full, so easing it cannot draw an ellipse.
  expect(frame().className).toContain('rounded-[25px]')
  expect(frame().className).not.toContain('rounded-full')
  expect(screen.getByRole('button', { name: 'Attach images or run a command' }).className).toContain('size-8')
  expect(screen.getByRole('button', { name: 'Send message' }).className).toContain('size-8')
  // Shut, the row's stand-in is the control; the real message stays mounted but out of reach.
  expect(screen.getByRole('button', { name: 'Follow up…' })).toBeTruthy()
  expect(message().getAttribute('aria-hidden')).toBe('true')
  expect(message().tabIndex).toBe(-1)
  const shut = [...frame().querySelectorAll('[inert]')]
  expect(shut.some((node) => node.textContent?.includes('Model One'))).toBe(true)
  // Permissions are the chat's (its More menu), not a composer control.
  expect(screen.queryByRole('button', { name: /Permissions/ })).toBeNull()
})

test('tapping the stand-in opens the card and focuses the message in the same tap; empty, it closes on blur', async () => {
  renderComposer()
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  expect(frame().dataset.expanded).toBe('true')
  expect(document.activeElement).toBe(message())
  expect(screen.getByRole('combobox', { name: 'Message' })).toBe(message())
  expect(screen.getByRole('button', { name: /^Model: Model One/ })).toBeTruthy()
  expect(frame().querySelector('[inert]')).toBeNull()
  // Open, 24px: concentric with the 32px circles 8px in.
  expect(frame().className).toContain('rounded-[24px]')

  act(() => message().blur())
  await wait(200)
  expect(frame().dataset.expanded).toBe('false')
})

test('a draft keeps the card open after focus leaves, and a press inside does not close it', async () => {
  renderComposer()
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  fireEvent.change(message(), { target: { value: 'Hello' } })
  act(() => message().blur())
  await wait(200)
  expect(frame().dataset.expanded).toBe('true')

  fireEvent.change(message(), { target: { value: '' } })
  act(() => message().focus())
  fireEvent.pointerDown(frame())
  act(() => message().blur())
  await wait(200)
  expect(frame().dataset.expanded).toBe('true')
})

test('a new chat keeps the card open, with the project switcher showing', () => {
  renderComposer({ activeSessionId: null, activeSession: null } as Partial<ChatContextValue>)
  expect(frame().dataset.expanded).toBe('true')
  expect(screen.getByRole('combobox', { name: 'Message' }).getAttribute('placeholder')).toBe(
    'Ask, plan, or build something',
  )
  expect(screen.getByRole('button', { name: /App/ })).toBeTruthy()
})

test('Full access puts a warning on the model button', () => {
  renderComposer({ approvalMode: 'full' } as Partial<ChatContextValue>)
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  expect(screen.getByRole('button', { name: /^Model: Model One/ }).getAttribute('aria-label')).toContain('Full access')
})

test('pressing the shut row does not open it, so a tap on its empty end cannot land on the model picker', () => {
  renderComposer()
  // The press begins on the row; only the stand-in's click opens the card.
  fireEvent.pointerDown(frame())
  expect(frame().dataset.expanded).toBe('false')
  const shut = [...frame().querySelectorAll('[inert]')]
  expect(shut.some((node) => node.textContent?.includes('Model One'))).toBe(true)
  expect(screen.queryByRole('dialog')).toBeNull()
})

test('a message sent while the agent works shows above the phone composer and can be taken back', async () => {
  // Queued rows are kept out of the transcript (they would split the live turn), so on a phone the
  // strip above the composer is the only place they show (docs/plan/lody-m1.md, L1).
  const withdrawQueued = mock(async () => 'also run the tests')
  renderComposer({
    activeSession: { ...session, status: 'working' },
    isWorking: true,
    messages: [
      {
        id: 'q1',
        sessionId: 's1',
        role: 'user',
        content: 'also run the tests',
        attachments: [],
        toolName: null,
        toolInput: null,
        toolStatus: null,
        status: 'pending',
        queued: 'steer',
        createdAt: 3,
      },
    ],
    withdrawQueued,
  } as Partial<ChatContextValue>)

  const strip = screen.getByRole('list', { name: 'Messages waiting to be sent' })
  expect(strip.textContent).toContain('also run the tests')
  expect(strip.textContent).toContain('as soon as it can')

  fireEvent.click(screen.getByRole('button', { name: 'Take this message back' }))
  await wait(0)
  expect(withdrawQueued).toHaveBeenCalledWith('q1')
  // Its text comes back into the box to edit or send again.
  expect(message().value).toBe('also run the tests')
})
