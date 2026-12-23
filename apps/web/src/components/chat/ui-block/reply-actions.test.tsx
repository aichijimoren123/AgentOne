import { afterEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext } from '@/state/events-context'
import { useSidePanel } from '@/state/side-panel-store'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Message } from '@/types'
import { MessageList } from '../MessageList'

afterEach(() => {
  cleanup()
  useSidePanel.setState({ projects: {} })
})

let clock = 0
function message(role: Message['role'], content: string, over: Partial<Message> = {}): Message {
  clock += 1
  return {
    id: `m${clock}`,
    sessionId: 's1',
    role,
    content,
    attachments: [],
    toolName: null,
    toolInput: null,
    toolStatus: null,
    status: 'complete',
    createdAt: clock,
    ...over,
  }
}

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

const session = { id: 's1', projectId: 'p1', workspacePath: '/work/desk', worktree: null }

function list(messages: Message[], chat: Partial<ChatContextValue> = {}) {
  const value = {
    activeSessionId: null,
    activeSession: session,
    messages,
    messagesLoaded: true,
    isWorking: false,
    isStreaming: false,
    decideToolCall: async () => {},
    sendMessage: async () => {},
    ...chat,
  } as unknown as ChatContextValue
  return (
    <TerminalContext.Provider value={terminals}>
      <EventsContext.Provider value={{ subscribe: () => () => {} }}>
        <ChatContext.Provider value={value}>
          <MessageList />
        </ChatContext.Provider>
      </EventsContext.Provider>
    </TerminalContext.Provider>
  )
}

const ask = 'Both match.\n\n```ui\n<Choice prompt="Next?" options={["Drop the old table", "Keep it"]} />\n```'
/** What a person reads: without the file-type badge, which is an icon made of letters. */
function words(element: Element | null) {
  const copy = element?.cloneNode(true) as Element
  for (const icon of copy.querySelectorAll('[aria-hidden="true"]')) icon.remove()
  return copy.textContent
}

/** In the block: the transcript's outline has a button per question, which can carry the same words. */
const button = (name: string) =>
  within(document.querySelector<HTMLElement>('[data-slot="ui-block"]')!).getByRole('button', {
    name,
  }) as HTMLButtonElement

test('a tap on the latest reply sends exactly the label, once', async () => {
  let finish = () => {}
  const sendMessage = mock(() => new Promise<void>((resolve) => (finish = resolve)))
  render(list([message('user', 'go'), message('assistant', ask)], { sendMessage }))
  expect(screen.getByRole('group', { name: 'Next?' })).toBeTruthy()
  const target = button('Drop the old table')
  act(() => {
    target.click()
    target.click()
    button('Keep it').click()
  })
  expect(sendMessage.mock.calls as unknown[][]).toEqual([['Drop the old table']])
  expect(button('Keep it').disabled).toBe(true)
  await act(async () => finish())
})

test('a failed send says why and can be tried again', async () => {
  const sendMessage = mock(async () => {
    throw new Error('The host is offline.')
  })
  render(list([message('user', 'go'), message('assistant', ask)], { sendMessage }))
  await act(async () => button('Keep it').click())
  expect(screen.getByRole('alert').textContent).toBe('The host is offline.')
  expect(button('Keep it').disabled).toBe(false)
})

test('buttons wait while the agent works', () => {
  const sendMessage = mock(async () => {})
  render(list([message('user', 'go'), message('assistant', ask)], { sendMessage, isWorking: true }))
  fireEvent.click(button('Keep it'))
  expect(button('Keep it').disabled).toBe(true)
  expect(sendMessage).not.toHaveBeenCalled()
})

test('an answered reply shows what was chosen, from the message that followed', () => {
  render(list([message('user', 'go'), message('assistant', ask), message('user', 'Keep it')]))
  expect(button('Keep it').getAttribute('aria-pressed')).toBe('true')
  expect(button('Drop the old table').getAttribute('aria-pressed')).toBe('false')
  expect(button('Drop the old table').disabled).toBe(true)
})

test('an answer typed instead closes the buttons with none chosen', () => {
  render(list([message('user', 'go'), message('assistant', ask), message('user', 'Neither, stop.')]))
  for (const name of ['Keep it', 'Drop the old table']) {
    expect(button(name).disabled).toBe(true)
    expect(button(name).getAttribute('aria-pressed')).toBe('false')
  }
})

test('a choice in a step above the reply does nothing', () => {
  const tool = message('tool', 'ok', { toolName: 'read', toolStatus: 'done' })
  clock -= 1
  const step = message('assistant', ask, { createdAt: tool.createdAt - 0.5 })
  const sendMessage = mock(async () => {})
  render(list([message('user', 'go', { createdAt: 0 }), step, tool, message('assistant', 'Done.')], { sendMessage }))
  const buttons = screen.getAllByRole('button', { name: 'Keep it', hidden: true })
  expect(buttons).toHaveLength(1)
  fireEvent.click(buttons[0]!)
  expect(sendMessage).not.toHaveBeenCalled()
})

test('a file link sits in its sentence and opens the file at its line', () => {
  const opened = mock(() => {})
  window.addEventListener('agent-desk:open-side-panel', opened)
  const reply =
    '```ui\n<Text>Fixed in <FileLink path="/work/desk/src/app.ts" line={42} />, see <FileLink path="docs/plan.md">the plan</FileLink>.</Text>\n```'
  render(list([message('user', 'go'), message('assistant', reply)]))
  expect(words(document.querySelector('[data-ui="Text"]'))).toBe('Fixed in app.ts:42, see the plan.')
  fireEvent.click(button('app.ts:42'))
  const panel = useSidePanel.getState().projects['local:p1']!
  expect(panel.tabs[0]?.history.at(-1)).toMatchObject({ path: 'src/app.ts', focus: { line: 42 } })
  expect(opened).toHaveBeenCalledTimes(1)
  window.removeEventListener('agent-desk:open-side-panel', opened)
})

test('a path outside the chat’s folder is shown but cannot be opened', () => {
  render(list([message('user', 'go'), message('assistant', '```ui\n<FileLink path="../../etc/passwd" />\n```')]))
  expect(document.querySelector('[data-ui="FileLink"]')?.tagName).toBe('SPAN')
})

test('loose text and links in a callout read as one paragraph', () => {
  const reply = '```ui\n<Callout>See <FileLink path="a.ts" /> first.</Callout>\n```'
  render(list([message('user', 'go'), message('assistant', reply)]))
  const note = screen.getByRole('note')
  expect(note.querySelectorAll('[data-ui="Text"]')).toHaveLength(1)
  expect(words(note)).toBe('See a.ts first.')
})
