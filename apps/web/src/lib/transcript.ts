// Pure helpers for merging server events into client state.

import type { Message, MessageRole, Session } from '@/types'

const ROLE_ORDER: Record<MessageRole, number> = { user: 0, assistant: 1, tool: 2 }

export function upsertSession(sessions: Session[], session: Session): Session[] {
  const next = sessions.filter((item) => item.id !== session.id)
  next.push(session)
  return next.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function upsertMessage(messages: Message[], message: Message): Message[] {
  const index = messages.findIndex((item) => item.id === message.id)
  if (index === -1) return [...messages, message]

  const existing = messages[index]
  // A late "streaming" upsert can carry less text than the tokens already applied; keep the longer text.
  const keepText =
    message.status === 'streaming' &&
    existing.content.length > message.content.length &&
    existing.content.startsWith(message.content)

  const next = messages.slice()
  next[index] = keepText ? { ...message, content: existing.content } : message
  return next
}

export function appendToken(messages: Message[], sessionId: string, messageId: string, delta: string): Message[] {
  const index = messages.findIndex((item) => item.id === messageId)
  if (index === -1) {
    return [
      ...messages,
      {
        id: messageId,
        sessionId,
        role: 'assistant',
        content: delta,
        attachments: [],
        toolName: null,
        toolInput: null,
        toolStatus: null,
        status: 'streaming',
        createdAt: Date.now(),
      },
    ]
  }
  const next = messages.slice()
  next[index] = { ...next[index], content: next[index].content + delta, status: 'streaming' }
  return next
}

/**
 * The snapshot is the server's view when the stream connected. Messages are never deleted,
 * so anything we already hold that the snapshot predates (e.g. the user message from a POST
 * that raced the stream) is kept.
 */
export function mergeSnapshot(current: Message[], snapshot: Message[]): Message[] {
  const ids = new Set(snapshot.map((message) => message.id))
  return [...snapshot, ...current.filter((message) => !ids.has(message.id))]
}

export function orderMessages(messages: Message[]): Message[] {
  return [...messages].sort((a, b) => a.createdAt - b.createdAt || ROLE_ORDER[a.role] - ROLE_ORDER[b.role])
}
