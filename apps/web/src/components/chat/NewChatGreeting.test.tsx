import { afterEach, expect, test } from 'bun:test'
import { cleanup, render, screen } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { NewChatGreeting } from './NewChatGreeting'

afterEach(() => {
  cleanup()
})

function renderGreeting(newChatProject: { name: string; workspacePath: string } | null) {
  const chat = { newChatProject } as unknown as ChatContextValue
  render(
    <ChatContext.Provider value={chat}>
      <NewChatGreeting />
    </ChatContext.Provider>,
  )
}

test('a new chat asks what to work on, naming its project with the path on hover', () => {
  renderGreeting({ name: 'AgentOne', workspacePath: '/Users/me/AgentOne' })
  const heading = screen.getByRole('heading')
  expect(heading.textContent).toBe('What should we work on in AgentOne?')
  expect(screen.getByText('AgentOne').getAttribute('title')).toBe('/Users/me/AgentOne')
})

test('with no project chosen, the question names none', () => {
  renderGreeting(null)
  expect(screen.getByRole('heading').textContent).toBe('What should we work on?')
})
