import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { setTerminal } from '@/api/endpoints'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { openSideChat, useSideDrafts } from '@/state/side-chat'
import { useSidePanel } from '@/state/side-panel-store'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Message, Project, Session } from '@/types'
import { SidePanel } from './SidePanel'

const realFetch = globalThis.fetch
const realSource = globalThis.EventSource
const originalPanels = useSidePanel.getState().projects
const streams: FakeStream[] = []
const latest = () => streams.at(-1)!
class FakeStream extends EventTarget {
  closed = false
  constructor(readonly url: string) {
    super()
    streams.push(this)
  }
  close() {
    this.closed = true
  }
  emit(type: string, data: unknown) {
    act(() => {
      this.dispatchEvent(new MessageEvent(type, { data: JSON.stringify(data) }))
    })
  }
}
const project = { id: 'side-project', workspacePath: '/test' } as Project
const session = { id: 'side-parent', projectId: project.id } as Session
const sendMain = mock(async () => {})
const stopMain = mock(async () => {})
const terminal = { current: { id: 'host-1', online: true }, hub: true } as TerminalContextValue
let calls: { path: string; body: unknown }[]
beforeEach(() => {
  setTerminal('host-1')
  calls = []
  globalThis.EventSource = FakeStream as unknown as typeof EventSource
  globalThis.fetch = (async (path: string, init?: RequestInit) => {
    calls.push({ path, body: init?.body ? JSON.parse(String(init.body)) : null })
    return Response.json({ id: 'side-1' }, { status: 202 })
  }) as unknown as typeof fetch
})
afterEach(() => {
  cleanup()
  setTerminal(null)
  useSidePanel.setState({ projects: originalPanels })
  useSideDrafts.setState({ drafts: {} })
  globalThis.fetch = realFetch
  streams.length = 0
  globalThis.EventSource = realSource
})

function view(parent = session) {
  const chat = {
    activeSession: parent,
    model: 'demo/offline',
    isWorking: true,
    sendMessage: sendMain,
    stop: stopMain,
  } as unknown as ChatContextValue
  return (
    <TooltipProvider>
      <TerminalContext.Provider value={terminal}>
        <ChatContext.Provider value={chat}>
          <SidePanel project={project} isDesktop onCollapse={() => {}} />
        </ChatContext.Provider>
      </TerminalContext.Provider>
    </TooltipProvider>
  )
}
const field = () => screen.getByRole('textbox', { name: 'Side Chat message' }) as HTMLTextAreaElement
const send = () => screen.getByRole('button', { name: 'Send side question' }) as HTMLButtonElement
const messages = [
  { id: 'question', role: 'user', content: 'Explain Git.', status: 'complete' },
  { id: 'reply', role: 'assistant', content: 'A **branch** is a pointer.', status: 'streaming' },
]
/** No button in the chat quotes a message for now, so the tests do what one would. */
const quote = (index: number, parent = session) =>
  act(() => openSideChat(parent, { ...messages[index], sessionId: parent.id } as Message))
const type = (text: string) => fireEvent.change(field(), { target: { value: text } })
const path = '/api/terminals/host-1/sessions/side-parent/side-chat'

test('quoting either speaker opens one tab and a streaming reply can be asked about without queueing or stopping the main chat', async () => {
  render(view())
  quote(0)
  const source = latest()
  expect(source.url).toBe(`${path}/stream`)
  source.emit('snapshot', { turns: [] })
  type('What is a pointer?')
  expect(screen.getByRole('blockquote').textContent).toContain('Explain Git.')
  quote(1)
  expect(screen.getAllByRole('tab', { name: 'Side Chat' })).toHaveLength(1)
  expect(screen.getByRole('blockquote').textContent).toContain('A branch is a pointer.')
  fireEvent.keyDown(field(), { key: 'Enter', shiftKey: true })
  expect(calls).toEqual([])
  fireEvent.click(send())
  await waitFor(() => expect(field().value).toBe(''))
  expect(calls).toEqual([{ path, body: { question: 'What is a pointer?', quoteId: 'reply', model: 'demo/offline' } }])
  const turn = { id: 'side-1', question: 'What is a pointer?', answer: '', running: true, error: null, quote: null }
  source.emit('turn', { type: 'turn', turn })
  source.emit('delta', { type: 'delta', id: turn.id, text: 'Reference' })
  const log = screen.getByRole('log', { name: 'Side conversation' })
  await waitFor(() => expect(log.textContent).toContain('Reference'))
  fireEvent.click(screen.getByRole('button', { name: 'Stop Side Chat' }))
  await waitFor(() => expect(calls[1]?.path).toBe(`${path}/side-1/stop`))
  expect(stopMain).not.toHaveBeenCalled()
  expect(sendMain).not.toHaveBeenCalled()
})

test('a quoted worktree message opens its own panel, not the shared project panel', () => {
  const parent = { ...session, worktree: { branch: 'desk/test', baseRef: 'main', baseCommit: 'abc', missing: false } }
  render(view(parent))
  quote(0, parent)
  expect(useSidePanel.getState().projects['host-1:side-project:side-parent']?.tabs.map((tab) => tab.tool)).toEqual([
    'side-chat',
  ])
  expect(latest().url).toBe(`${path}/stream`)
})

test('side drafts, quotes and replies follow the parent rather than the shared project', () => {
  const app = render(view())
  quote(1)
  const old = latest()
  old.emit('snapshot', { turns: [{ id: 'a', question: 'First topic', answer: 'First reply', running: false }] })
  type('First draft')
  app.rerender(view({ ...session, id: 'another' }))
  expect(old.closed).toBe(true)
  expect(latest().url).toEndWith('/sessions/another/side-chat/stream')
  latest().emit('snapshot', { turns: [] })
  expect(screen.queryByText('First reply')).toBeNull()
  expect(field().value).toBe('')
  expect(screen.queryByRole('button', { name: 'Remove quote' })).toBeNull()
  app.rerender(view())
  expect(field().value).toBe('First draft')
  fireEvent.click(screen.getByRole('button', { name: 'Remove quote' }))
  expect(screen.queryByRole('blockquote')).toBeNull()
})

test('refused sends retain the question and quote, and a fresh stream snapshot replaces stale state', async () => {
  globalThis.fetch = (async () =>
    Response.json({ error: 'Message unavailable.' }, { status: 400 })) as unknown as typeof fetch
  render(view())
  quote(0)
  const source = latest()
  source.emit('snapshot', { turns: [] })
  type('What did I mean?')
  fireEvent.click(send())
  expect(await screen.findByText('Message unavailable.')).toBeTruthy()
  expect(field().value).toBe('What did I mean?')
  expect(screen.getByRole('blockquote')).toBeTruthy()
  source.emit('error', {})
  expect(send().disabled).toBe(true)
  source.emit('snapshot', { turns: [] })
  expect(send().disabled).toBe(false)
})

test('a token in the main chat does not redraw the panel or Side Chat', () => {
  let reads = 0
  // The panel reads its project's folder each time it draws.
  const counted = {
    id: project.id,
    get workspacePath() {
      reads += 1
      return '/test'
    },
  } as Project
  const collapse = () => {}
  const chat = { activeSession: session, model: 'demo/offline', messages: [] } as unknown as ChatContextValue
  const at = (value: ChatContextValue) => (
    <TooltipProvider>
      <TerminalContext.Provider value={terminal}>
        <ChatContext.Provider value={value}>
          <SidePanel project={counted} isDesktop onCollapse={collapse} />
        </ChatContext.Provider>
      </TerminalContext.Provider>
    </TooltipProvider>
  )
  const app = render(at(chat))
  const drawn = reads
  expect(drawn).toBeGreaterThan(0)
  app.rerender(at({ ...chat, messages: [{ id: 'm', content: 'token' } as Message] }))
  expect(reads).toBe(drawn)
  app.rerender(at({ ...chat, activeSession: { ...session, title: 'Renamed' } as Session }))
  expect(reads).toBeGreaterThan(drawn)
})
