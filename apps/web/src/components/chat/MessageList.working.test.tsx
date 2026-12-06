import { afterEach, expect, test } from 'bun:test'
import { cleanup, render } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext } from '@/state/events-context'
import { TerminalContext, type TerminalContextValue } from '@/state/terminal-context'
import type { Message } from '@/types'
import { MessageList } from './MessageList'

afterEach(cleanup)

const user: Message = {
  id: 'u1',
  sessionId: 's1',
  role: 'user',
  content: 'Question at the top',
  attachments: [],
  toolName: null,
  toolInput: null,
  toolStatus: null,
  status: 'complete',
  createdAt: 1,
}

const terminals: TerminalContextValue = {
  hub: false,
  terminals: [],
  current: null,
  requestedId: null,
  profile: null,
  select: () => {},
  refresh: async () => {},
  subscribeHub: () => () => {},
}

function renderList(chat: Pick<ChatContextValue, 'isWorking' | 'isStreaming' | 'messages'>) {
  return render(
    <TerminalContext.Provider value={terminals}>
      <EventsContext.Provider value={{ subscribe: () => () => {} }}>
        <ChatContext.Provider
          value={
            {
              activeSessionId: null,
              activeSession: null,
              messagesLoaded: true,
              decideToolCall: async () => {},
              ...chat,
            } as ChatContextValue
          }
        >
          <MessageList />
        </ChatContext.Provider>
      </EventsContext.Provider>
    </TerminalContext.Provider>,
  )
}

test('thinking sits inside the pinned question instead of a row beneath it', () => {
  renderList({ isWorking: true, isStreaming: false, messages: [user] })
  const question = document.querySelector('[data-message-id="u1"]')
  expect(question?.textContent).toContain('Question at the top')
  expect(question?.textContent).toContain('Thinking')
  expect(document.querySelector('[data-message-id="working-status"]')).toBeNull()
})

test('a streaming reply does not mount a status row under the question', () => {
  renderList({ isWorking: true, isStreaming: true, messages: [user] })
  const question = document.querySelector('[data-message-id="u1"]')
  expect(question?.textContent).toContain('Question at the top')
  expect(question?.textContent).not.toContain('Thinking')
})
