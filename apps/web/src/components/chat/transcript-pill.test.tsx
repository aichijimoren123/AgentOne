import { readFileSync } from 'node:fs'
import { afterEach, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import type { Message } from '@/types'
import { TurnView, type TurnGroup } from './TurnTrace'
import { UserMessage } from './UserMessage'

/** "Worked for …" and "Show full message" share one look: text at rest, a pill on hover and press. */

function row(id: string, role: Message['role'], content: string, extra: Partial<Message> = {}): Message {
  return {
    id,
    sessionId: 's',
    role,
    content,
    attachments: [],
    toolName: role === 'tool' ? 'bash' : null,
    toolInput: role === 'tool' ? { command: 'ls' } : null,
    toolStatus: role === 'tool' ? 'done' : null,
    status: 'complete',
    createdAt: 1,
    ...extra,
  }
}

const turn: TurnGroup = {
  id: 't',
  userMessageId: 'u',
  work: [{ kind: 'tools', tools: [row('tool', 'tool', 'ok')] }],
  finalMessages: [row('a', 'assistant', 'A reply that was cut', { truncated: true })],
  startedAt: 0,
  endedAt: 12_000,
  live: false,
}

function renderTurn(expandMessage = mock(() => new Promise<void>(() => {}))) {
  render(
    <ChatContext.Provider value={{ expandMessage } as unknown as ChatContextValue}>
      <TurnView turn={turn} onDecide={async () => {}} />
    </ChatContext.Provider>,
  )
  return expandMessage
}

afterEach(cleanup)

test('both text buttons are pills on hover and press, with the label on the prose edge', () => {
  renderTurn()
  for (const name of ['Worked for 12s', 'Show full message']) {
    const classes = new Set(screen.getByRole('button', { name }).className.split(/\s+/))
    expect(classes.has('rounded-(--radius-control)')).toBe(true)
    expect(classes.has('hoverable:hover:bg-surface-hover')).toBe(true)
    expect(classes.has('active:bg-foreground/12')).toBe(true)
    expect(classes.has('-ml-2')).toBe(true)
    expect(classes.has('px-2')).toBe(true)
  }
})

test('a truncated user message aligns Show full message under its right-aligned bubble', () => {
  const expandMessage = mock(() => new Promise<void>(() => {}))
  render(
    <ChatContext.Provider value={{ expandMessage } as unknown as ChatContextValue}>
      <UserMessage message={row('u1', 'user', 'A long question', { truncated: true })} />
    </ChatContext.Provider>,
  )
  const classes = new Set(screen.getByRole('button', { name: 'Show full message' }).className.split(/\s+/))
  expect(classes.has('self-end')).toBe(true)
  expect(classes.has('ml-0')).toBe(true)
  expect(classes.has('-ml-2')).toBe(false)
})

test('hoverable:hover uses :where(:hover) so active and open states beat hover on a fine pointer', () => {
  const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf8')
  expect(css).toContain('@custom-variant hover')
  expect(css).toContain('&:where(:hover)')
})

test('the pills still open the steps and ask for the rest of the message', () => {
  const expandMessage = renderTurn()
  const work = screen.getByRole('button', { name: 'Worked for 12s' })
  expect(work.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(work)
  expect(work.getAttribute('aria-expanded')).toBe('true')

  fireEvent.click(screen.getByRole('button', { name: 'Show full message' }))
  expect(expandMessage).toHaveBeenCalledWith('a')
  expect(screen.getByRole('button', { name: 'Loading…' }).hasAttribute('disabled')).toBe(true)
})
