import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatContext, FirstMessageError, type ChatContextValue } from '@/state/chat-context'
import { useComposerDrafts } from '@/state/composer-draft-store'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Project, ReturnedMessage, Session, Terminal } from '@/types'
import { Composer } from './Composer'

const project: Project = {
  id: 'p1',
  name: 'App',
  slug: 'app',
  workspacePath: '/work/app',
  createdAt: 1,
  branch: 'main',
}

function makeSession(id: string, title: string): Session {
  return {
    id,
    projectId: 'p1',
    projectName: 'App',
    projectSlug: 'app',
    workspacePath: '/work/app',
    title,
    status: 'settled',
    createdAt: 1,
    updatedAt: 2,
    wakeEnabled: true,
    approvalMode: 'ask',
    lastWakeAt: null,
    runKind: null,
  }
}

const sessionA = makeSession('s1', 'First chat')
const sessionB = makeSession('s2', 'Second chat')
const realFetch = globalThis.fetch
const realMatchMedia = window.matchMedia

function makeChat(activeSessionId: string | null, overrides: Partial<ChatContextValue> = {}): ChatContextValue {
  const activeSession = activeSessionId === 's1' ? sessionA : activeSessionId === 's2' ? sessionB : null
  return {
    projects: [project],
    newChatProject: project,
    activeSessionId,
    activeSession,
    messages: [],
    isWorking: false,
    pendingToolCall: null,
    models: [{ id: 'm1', name: 'Model One', provider: 'p', images: true }],
    modelsLoaded: true,
    model: 'm1',
    setModel: () => {},
    thinkingLevel: 'off',
    setThinkingLevel: () => {},
    approvalMode: 'ask',
    setApprovalMode: async () => {},
    sendMessage: async () => {},
    stop: async () => [],
    compact: async () => {},
    startNewChat: () => {},
    ...overrides,
  } as unknown as ChatContextValue
}

function wrap(chat: ChatContextValue, terminal?: TerminalContextValue) {
  const body = (
    <TooltipProvider>
      <ChatContext.Provider value={chat}>
        <Composer />
      </ChatContext.Provider>
    </TooltipProvider>
  )
  return terminal ? <TerminalContext.Provider value={terminal}>{body}</TerminalContext.Provider> : body
}

function textarea() {
  return document.querySelector('textarea[name="message"]') as HTMLTextAreaElement
}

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

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 15))
  })
}

beforeEach(() => {
  localStorage.clear()
  useComposerDrafts.getState().resetAll()
  globalThis.fetch = (async () => Response.json({})) as typeof fetch
})

afterEach(() => {
  cleanup()
  useComposerDrafts.getState().resetAll()
  localStorage.clear()
  globalThis.fetch = realFetch
  window.matchMedia = realMatchMedia
})

test('switching sessions keeps each session draft and the new-chat draft separate', () => {
  const view = render(wrap(makeChat('s1')))
  fireEvent.change(textarea(), { target: { value: 'draft in first chat' } })

  view.rerender(wrap(makeChat('s2')))
  expect(textarea().value).toBe('')
  fireEvent.change(textarea(), { target: { value: 'draft in second chat' } })

  view.rerender(wrap(makeChat(null)))
  expect(textarea().value).toBe('')
  fireEvent.change(textarea(), { target: { value: 'draft for new chat' } })

  view.rerender(wrap(makeChat('s1')))
  expect(textarea().value).toBe('draft in first chat')

  view.rerender(wrap(makeChat('s2')))
  expect(textarea().value).toBe('draft in second chat')

  view.rerender(wrap(makeChat(null)))
  expect(textarea().value).toBe('draft for new chat')
})

test('sending clears only the sent session draft', async () => {
  const sendMessage = mock(async () => {})
  const view = render(wrap(makeChat('s1', { sendMessage })))
  fireEvent.change(textarea(), { target: { value: 'send this' } })

  view.rerender(wrap(makeChat('s2', { sendMessage })))
  fireEvent.change(textarea(), { target: { value: 'keep this' } })

  view.rerender(wrap(makeChat('s1', { sendMessage })))
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  await settle()
  expect(sendMessage).toHaveBeenCalledWith('send this', [], undefined)
  expect(textarea().value).toBe('')

  view.rerender(wrap(makeChat('s2', { sendMessage })))
  expect(textarea().value).toBe('keep this')
})

test('a failed send restores text back into the originating session even after switching away', async () => {
  let rejectSend!: (reason: Error) => void
  const sendMessage = mock(
    () =>
      new Promise<void>((_, reject) => {
        rejectSend = reject
      }),
  )
  const view = render(wrap(makeChat('s1', { sendMessage })))
  fireEvent.change(textarea(), { target: { value: 'failed draft' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

  // Switch to s2 and type there before s1's send rejects.
  view.rerender(wrap(makeChat('s2', { sendMessage })))
  fireEvent.change(textarea(), { target: { value: 'second draft' } })

  await act(async () => {
    rejectSend(new Error('Network down'))
  })
  await settle()

  // s2 stays untouched.
  expect(textarea().value).toBe('second draft')

  // s1 gets its failed draft and error back.
  view.rerender(wrap(makeChat('s1', { sendMessage })))
  expect(textarea().value).toBe('failed draft')
  expect(screen.getByRole('alert').textContent).toContain('Network down')
})

test('attached files stay scoped to their session and late uploads land in the originating session', async () => {
  let resolveUpload!: (response: Response) => void
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input) === '/api/uploads' && init?.method === 'POST') {
      return new Promise<Response>((resolve) => {
        resolveUpload = resolve
      })
    }
    return Response.json({})
  }) as typeof fetch

  const view = render(wrap(makeChat('s1')))
  const input = document.querySelector('input[type="file"][name="files"]') as HTMLInputElement
  fireEvent.change(input, { target: { files: [new File(['hello'], 'doc.txt', { type: 'text/plain' })] } })
  expect(screen.getByRole('group', { name: 'Attached files' }).textContent).toContain('doc.txt')

  // Switch to s2 before upload completes.
  view.rerender(wrap(makeChat('s2')))
  expect(screen.queryByRole('group', { name: 'Attached files' })).toBeNull()

  await act(async () => {
    resolveUpload(
      Response.json({ upload: { id: 'up_1', name: 'doc.txt', size: 5, mimeType: 'text/plain' } }, { status: 201 }),
    )
  })
  await settle()

  // Still not in s2.
  expect(screen.queryByRole('group', { name: 'Attached files' })).toBeNull()

  // Back in s1, the uploaded file is ready.
  view.rerender(wrap(makeChat('s1')))
  const group = screen.getByRole('group', { name: 'Attached files' })
  expect(group.textContent).toContain('doc.txt')
  expect(group.textContent).toContain('5 B')
})

test('stop returns queued text to the session where Stop was pressed', async () => {
  let resolveStop!: (items: ReturnedMessage[]) => void
  const stop = mock(
    () =>
      new Promise<ReturnedMessage[]>((resolve) => {
        resolveStop = resolve
      }),
  )
  const view = render(wrap(makeChat('s1', { isWorking: true, stop })))
  fireEvent.click(screen.getByRole('button', { name: 'Stop the agent' }))

  view.rerender(wrap(makeChat('s2', { isWorking: false, stop })))
  fireEvent.change(textarea(), { target: { value: 'other chat' } })

  await act(async () => {
    resolveStop([{ text: 'queued from s1', images: 0 }])
  })
  await settle()

  expect(textarea().value).toBe('other chat')
  view.rerender(wrap(makeChat('s1', { isWorking: false, stop })))
  expect(textarea().value).toBe('queued from s1')
})

test('phone composer restores a cached draft and opens expanded when re-entering a session', () => {
  installPhone()
  const first = render(wrap(makeChat('s1')))
  fireEvent.click(screen.getByRole('button', { name: 'Follow up…' }))
  fireEvent.change(textarea(), { target: { value: 'phone draft' } })
  first.unmount()

  render(wrap(makeChat('s1')))
  const frame = document.querySelector('[data-phone-composer]') as HTMLElement
  expect(frame.dataset.expanded).toBe('true')
  expect(textarea().value).toBe('phone draft')
})

test('drafts are isolated across hub terminals with the same session id', () => {
  const makeTerminal = (id: string) =>
    ({
      hub: true,
      terminals: [],
      current: {
        id,
        label: id,
        platform: 'darwin',
        version: '1',
        createdAt: 1,
        lastSeenAt: null,
        online: true,
      } as Terminal,
      requestedId: id,
      profile: null,
      select: () => {},
      refresh: async () => {},
      subscribeHub: () => () => {},
    }) as TerminalContextValue

  const view = render(wrap(makeChat('s1'), makeTerminal('host-a')))
  fireEvent.change(textarea(), { target: { value: 'on host A' } })

  view.rerender(wrap(makeChat('s1'), makeTerminal('host-b')))
  expect(textarea().value).toBe('')
  fireEvent.change(textarea(), { target: { value: 'on host B' } })

  view.rerender(wrap(makeChat('s1'), makeTerminal('host-a')))
  expect(textarea().value).toBe('on host A')
})

test('a new chat whose first message fails puts it back in the chat that was created, not the new-chat box', async () => {
  let rejectSend!: (reason: Error) => void
  const sendMessage = mock(
    () =>
      new Promise<void>((_, reject) => {
        rejectSend = reject
      }),
  )
  const view = render(wrap(makeChat(null, { sendMessage })))
  fireEvent.change(textarea(), { target: { value: 'first message' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))

  // The provider created the chat and opened it, then the message itself failed.
  view.rerender(wrap(makeChat('s2', { sendMessage })))
  await act(async () => {
    rejectSend(new FirstMessageError('Model refused', 's2'))
  })
  await settle()

  expect(textarea().value).toBe('first message')
  expect(screen.getByRole('alert').textContent).toContain('Model refused')

  // The new-chat box stays empty, with no error of its own.
  view.rerender(wrap(makeChat(null, { sendMessage })))
  expect(textarea().value).toBe('')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('a Stop in flight in one chat does not disable Stop in another', async () => {
  const stop = mock(() => new Promise<ReturnedMessage[]>(() => {}))
  const view = render(wrap(makeChat('s1', { isWorking: true, stop })))
  fireEvent.click(screen.getByRole('button', { name: 'Stop the agent' }))
  expect((screen.getByRole('button', { name: 'Stop the agent' }) as HTMLButtonElement).disabled).toBe(true)

  view.rerender(wrap(makeChat('s2', { isWorking: true, stop })))
  expect((screen.getByRole('button', { name: 'Stop the agent' }) as HTMLButtonElement).disabled).toBe(false)

  view.rerender(wrap(makeChat('s1', { isWorking: true, stop })))
  expect((screen.getByRole('button', { name: 'Stop the agent' }) as HTMLButtonElement).disabled).toBe(true)
})

test('a chat whose worktree was released takes a message: sending it brings the worktree back', async () => {
  const sendMessage = mock(async () => {})
  const worktree = { branch: 'feat/login', baseRef: 'main', baseCommit: 'abc1234', missing: true }
  render(wrap(makeChat('s1', { activeSession: { ...sessionA, worktree }, sendMessage })))
  expect(screen.getByRole('alert').textContent).toContain('Your next message checks it out again from feat/login')
  fireEvent.change(textarea(), { target: { value: 'go on' } })
  const button = screen.getByRole('button', { name: 'Send message' }) as HTMLButtonElement
  expect(button.disabled).toBe(false)
  fireEvent.click(button)
  await settle()
  expect(sendMessage).toHaveBeenCalledTimes(1)
})

test('a token in the reply does not redraw the box, and a queued message still shows', () => {
  let reads = 0
  const models: ChatContextValue['models'] = [{ id: 'm1', name: 'Model One', provider: 'p', images: true }]
  // The box looks its model up each time it draws.
  models.find = ((...args: Parameters<typeof models.find>) => {
    reads += 1
    return Array.prototype.find.apply(models, args)
  }) as typeof models.find
  const chat = makeChat('s1', { models, isWorking: true })
  const app = render(wrap(chat))
  const drawn = reads
  expect(drawn).toBeGreaterThan(0)
  const reply = { id: 'r', role: 'assistant', content: 'token', status: 'streaming', attachments: [] }
  app.rerender(wrap({ ...chat, messages: [reply] as unknown as ChatContextValue['messages'] }))
  expect(reads).toBe(drawn)
  const waiting = { id: 'q', role: 'user', content: 'Next', status: 'pending', queued: 'followUp', attachments: [] }
  app.rerender(wrap({ ...chat, messages: [reply, waiting] as unknown as ChatContextValue['messages'] }))
  expect(reads).toBe(drawn)
  expect(screen.getByRole('button', { name: 'Queued, 1 message' })).toBeTruthy()
})
