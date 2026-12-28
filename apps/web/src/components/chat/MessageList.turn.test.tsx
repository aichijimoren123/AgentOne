import { afterEach, beforeEach, expect, test } from 'bun:test'
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext } from '@/state/events-context'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Message, Session } from '@/types'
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

function list(
  messages: Message[],
  isWorking: boolean,
  preparingTool: string | null = null,
  activeSession: Partial<Session> | null = null,
) {
  const chat = {
    activeSessionId: null,
    activeSession,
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

test('the steps stay open under every text and fold once, when the turn ends', async () => {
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
    // Below the steps, where a reply would stay, until a tool shows it was one more step.
    expect(inSteps('x')).toBe(messages.some((message) => message.id === 't2'))
    expect(seconds()).toBeGreaterThanOrEqual(shown)
    shown = seconds()
  }
  expect(inSteps('y')).toBe(false)
  const reply = document.querySelector('[data-text="y"]')

  view.rerender(list([...frames[3].slice(0, -1), text('y', 45, 'Done, and it works.')], false))
  expect(headers()[0].textContent).toStartWith('Worked for')
  // Once its last words are on screen, which `useSmoothStream` takes a moment to show.
  await waitFor(() => expect(isOpen(headers()[0])).toBe(false))
  expect(inSteps('x')).toBe(true)
  expect(inSteps('y')).toBe(false)
  // The same element from its first word on: it was never taken down and drawn elsewhere.
  expect(document.querySelector('[data-text="y"]')).toBe(reply)
  // The last row began at 45s; the clock that already read a minute does not turn back.
  expect(seconds()).toBeGreaterThanOrEqual(shown)
})

test('a whole message, such as send_message or a retried error, does not end a turn that goes on', () => {
  const messages = [user(), tool('t1', 1), text('x', 5, 'The build is green.')]
  const view = render(list(messages, true))
  expect(isOpen(headers()[0])).toBe(true)
  expect(inSteps('x')).toBe(false)
  view.rerender(list([...messages, tool('t2', 9, 'running')], true))
  expect(isOpen(headers()[0])).toBe(true)
  expect(inSteps('x')).toBe(true)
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

test('a finished turn stays finished while the chat is compacted, or before a later run has written anything', () => {
  const done = [user('u1', -7200), tool('t1', -7195), text('y', -7180, 'All done.')]
  const finished = () => {
    expect(headers()[0].textContent).toStartWith('Worked for 20s')
    expect(isOpen(headers()[0])).toBe(false)
    expect(inSteps('y')).toBe(false)
    expect(screen.getByRole('button', { name: 'Copy reply' })).toBeTruthy()
  }
  const view = render(list(done, false))
  finished()
  view.rerender(list(done, true, null, { runKind: 'compaction' }))
  finished()
  view.rerender(list(done, true, null, { runKind: 'wake' }))
  finished()
  view.rerender(list([...done, user('u2', 0)], true))
  finished()
})

test('a chat opened while it is compacted shows its last turn as finished', () => {
  const done = [user('u1', -7200), tool('t1', -7195), text('y', -7180, 'All done.')]
  render(list(done, true, null, { runKind: 'compaction' }))
  expect(headers()[0].textContent).toStartWith('Worked for 20s')
  expect(isOpen(headers()[0])).toBe(false)
})

test('a turn stopped on a tool does not open again, nor count on, while the next one works', () => {
  const stopped = [user('u1', -7200), tool('t1', -7195)]
  const view = render(list(stopped, false))
  view.rerender(list(stopped, true))
  view.rerender(list([...stopped, user('u2', 0), tool('t2', 1, 'running')], true))
  expect(headers().map(isOpen)).toEqual([false, true])
  expect(headers()[0].textContent).toStartWith('Worked for 5s')
})

/** Whether the text below the steps is put away with them. */
const tucked = (id: string) => document.querySelector(`[data-text="${id}"]`)!.closest('.hidden') !== null

test('steps folded by hand keep the text being written with them, until the turn ends', () => {
  const view = render(list([user(), tool('t1', 1)], true))
  fireEvent.click(headers()[0])
  view.rerender(list([user(), tool('t1', 1), text('y', 5, 'The answer', { status: 'streaming' })], true))
  expect(isOpen(headers()[0])).toBe(false)
  expect(inSteps('y')).toBe(false)
  expect(tucked('y')).toBe(true)
  expect(screen.getByText('Thinking')).toBeTruthy()
  const reply = document.querySelector('[data-text="y"]')

  // Opening them shows it; folding puts it away again.
  fireEvent.click(headers()[0])
  expect(tucked('y')).toBe(false)
  fireEvent.click(headers()[0])
  expect(tucked('y')).toBe(true)

  view.rerender(list([user(), tool('t1', 1), text('y', 5, 'The answer is 4.')], false))
  expect(isOpen(headers()[0])).toBe(false)
  expect(tucked('y')).toBe(false)
  expect(document.querySelector('[data-text="y"]')).toBe(reply)
})

test('steps folded by hand still show a text the provider marked as the reply while it is written', () => {
  const view = render(list([user(), tool('t1', 1)], true))
  fireEvent.click(headers()[0])
  view.rerender(list([user(), tool('t1', 1), text('y', 5, 'So', { status: 'streaming', answer: true })], true))
  expect(tucked('y')).toBe(false)
})

test('an error that was retried is a step; the last one, with only a note after it, is what the turn came to', () => {
  const error = (id: string, at: number) => text(id, at, '**The model returned an error.** Connection error.')
  const view = render(list([user(), tool('t1', 1), error('e1', 2), error('e2', 4), text('y', 9, 'Done.')], false))
  expect([inSteps('e1'), inSteps('e2'), inSteps('y')]).toEqual([true, true, false])

  view.rerender(list([user(), error('e1', 2), error('e2', 4), text('n', 9, '_Stopped._')], false))
  expect([inSteps('e1'), inSteps('e2'), inSteps('n')]).toEqual([true, false, false])
})
