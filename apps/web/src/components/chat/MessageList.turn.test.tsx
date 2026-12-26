import { afterEach, beforeEach, expect, test } from 'bun:test'
import { cleanup, render, screen, within } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext } from '@/state/events-context'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Message } from '@/types'
import { MessageList } from './MessageList'

/** How a turn looks frame by frame while it runs (docs/plan/turn-text-phase.md). */

afterEach(cleanup)

let start = 0
beforeEach(() => {
  start = Date.now() - 60_000
})

function row(id: string, seconds: number, message: Partial<Message>): Message {
  return {
    id,
    sessionId: 's1',
    role: 'assistant',
    content: '',
    attachments: [],
    toolName: null,
    toolInput: null,
    toolStatus: null,
    status: 'complete',
    createdAt: start + seconds * 1000,
    ...message,
  }
}
const user = (id = 'u1', seconds = 0) => row(id, seconds, { role: 'user', content: 'Please fix it' })
const text = (id: string, seconds: number, content: string, more: Partial<Message> = {}) =>
  row(id, seconds, { content, ...more })
const tool = (id: string, seconds: number, toolStatus: Message['toolStatus'] = 'done') =>
  row(id, seconds, { role: 'tool', toolName: 'read', toolInput: { path: `${id}.ts` }, toolStatus })

const terminals = {
  hub: false,
  terminals: [],
  current: null,
  requestedId: null,
  profile: null,
  select: () => {},
  refresh: async () => {},
  subscribeHub: () => () => {},
} as TerminalContextValue

function list(messages: Message[], isWorking: boolean, preparingTool: string | null = null) {
  const chat = {
    activeSessionId: null,
    activeSession: null,
    messagesLoaded: true,
    decideToolCall: async () => {},
    messages,
    isWorking,
    isStreaming: messages.some((message) => message.status === 'streaming'),
    preparingTool,
  } as unknown as ChatContextValue
  return (
    <TerminalContext.Provider value={terminals}>
      <EventsContext.Provider value={{ subscribe: () => () => {} }}>
        <ChatContext.Provider value={chat}>
          <MessageList />
        </ChatContext.Provider>
      </EventsContext.Provider>
    </TerminalContext.Provider>
  )
}

const headers = () => screen.queryAllByRole('button', { name: /^(Working|Worked)/ })
const isOpen = (header: HTMLElement) => header.getAttribute('aria-expanded') === 'true'
/** Whether this text sits among the steps rather than below them as the reply. */
const inSteps = (id: string) =>
  Boolean(document.querySelector(`[data-text="${id}"]`)!.closest('[data-slot="trace-collapsible-content"]'))
/** The time the first header shows, in seconds. */
function seconds() {
  const [, minutes, rest] = /for (?:(\d+)m)? ?(?:(\d+)s)?/.exec(headers()[0].textContent!)!
  return Number(minutes ?? 0) * 60 + Number(rest ?? 0)
}

test('a text between two tools stays among the open steps; the steps fold once, when the turn ends', () => {
  const words = 'Now I will edit it.'
  const view = render(list([user(), tool('t1', 1)], true))
  const frames: Message[][] = [
    [user(), tool('t1', 1), text('x', 20, 'Now I', { status: 'streaming' })],
    [user(), tool('t1', 1), text('x', 20, words)],
    [user(), tool('t1', 1), text('x', 20, words), tool('t2', 40, 'running')],
    [user(), tool('t1', 1), text('x', 20, words), tool('t2', 40), text('y', 45, 'Done, and', { status: 'streaming' })],
  ]
  let shown = 0
  for (const messages of frames) {
    view.rerender(list(messages, true))
    expect(headers()).toHaveLength(1)
    expect(headers()[0].textContent).toStartWith('Working for')
    expect(isOpen(headers()[0])).toBe(true)
    expect(inSteps('x')).toBe(true)
    expect(seconds()).toBeGreaterThanOrEqual(shown)
    shown = seconds()
  }
  expect(inSteps('y')).toBe(true)

  view.rerender(list([...frames[3].slice(0, -1), text('y', 45, 'Done, and it works.')], false))
  expect(headers()[0].textContent).toStartWith('Worked for')
  expect(isOpen(headers()[0])).toBe(false)
  expect(inSteps('x')).toBe(true)
  expect(inSteps('y')).toBe(false)
  // The last row began at 45s; the clock that already read a minute does not turn back.
  expect(seconds()).toBeGreaterThanOrEqual(shown)
})

test('a whole message, such as send_message or a retried error, does not end a turn that goes on', () => {
  const messages = [user(), tool('t1', 1), text('x', 5, 'The build is green.')]
  const view = render(list(messages, true))
  expect(isOpen(headers()[0])).toBe(true)
  expect(inSteps('x')).toBe(true)
  view.rerender(list([...messages, tool('t2', 9, 'running')], true))
  expect(isOpen(headers()[0])).toBe(true)
})

test('a text the provider marked as the reply folds the steps while it is written; a tool after it opens them', () => {
  const reply = text('y', 10, 'All done', { status: 'streaming', answer: true })
  const view = render(list([user(), tool('t1', 1), reply], true))
  expect(isOpen(headers()[0])).toBe(false)
  expect(inSteps('y')).toBe(false)
  view.rerender(list([user(), tool('t1', 1), { ...reply, status: 'complete' }, tool('t2', 20, 'running')], true))
  expect(isOpen(headers()[0])).toBe(true)
  expect(inSteps('y')).toBe(true)
})

test('a reply with no tools is plain text from its first word, with no steps over it', () => {
  const view = render(list([user(), text('x', 1, 'Hello', { status: 'streaming' })], true))
  expect(headers()).toHaveLength(0)
  expect(inSteps('x')).toBe(false)
  view.rerender(list([user(), text('x', 1, 'Hello there.')], false))
  expect(headers()).toHaveLength(0)
})

test('a message sent between two tools leaves the steps above it open, without a copy button, until the run ends', () => {
  const first = [user(), tool('t1', 1), tool('t2', 5, 'running')]
  const view = render(list(first, true))
  const cut = [user(), tool('t1', 1), tool('t2', 5), user('u2', 8)]
  view.rerender(list(cut, true))
  expect(headers()[0].textContent).toStartWith('Working for')
  expect(isOpen(headers()[0])).toBe(true)
  const above = within(document.querySelector<HTMLElement>('[data-message-id="turn:u1"]')!)
  expect(above.queryByRole('button', { name: /copy/i })).toBeNull()

  view.rerender(list([...cut, tool('t3', 10), text('y', 12, 'Both done.')], false))
  expect(headers().map(isOpen)).toEqual([false, false])
})

test('a turn that ended on a tool before this run stays folded while the next one works', () => {
  render(list([user(), tool('t1', 1), user('u2', 20), tool('t2', 21, 'running')], true))
  expect(headers().map(isOpen)).toEqual([false, true])
})

test('between steps the last line names the tool being written out', () => {
  const messages = [user(), tool('t1', 1), text('x', 5, 'Now the file.')]
  const view = render(list(messages, true, 'write'))
  expect(screen.getByText('Writing a file')).toBeTruthy()
  view.rerender(list(messages, true))
  expect(screen.queryByText('Writing a file')).toBeNull()
  expect(screen.getByText('Thinking')).toBeTruthy()
})
