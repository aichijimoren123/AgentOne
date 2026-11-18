// Pure helpers for merging server events into client state.

import type { Message, MessageRole, Session } from '../types'

const ROLE_ORDER: Record<MessageRole, number> = { user: 0, assistant: 1, tool: 2 }

export function upsertSession(sessions: Session[], session: Session): Session[] {
  const next = sessions.filter((item) => item.id !== session.id)
  next.push(session)
  return next.sort((a, b) => b.updatedAt - a.updatedAt)
}

export function upsertMessage(messages: Message[], message: Message): Message[] {
  const index = messages.findIndex((item) => item.id === message.id)
  if (index === -1) return [...messages, message]

  const next = messages.slice()
  next[index] = message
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

/** Each reconnect snapshot is authoritative, including rows retracted while disconnected. */
export function mergeSnapshot(_current: Message[], snapshot: Message[]): Message[] {
  return snapshot
}

export function replaceProjection(
  messages: Message[],
  event: { sourceId: string; messages: Message[]; retractedIds: string[] },
): Message[] {
  const removed = new Set([...event.retractedIds, ...event.messages.map((message) => message.id)])
  return [
    ...messages.filter((message) => message.projection?.sourceId !== event.sourceId && !removed.has(message.id)),
    ...event.messages,
  ]
}

export function orderMessages(messages: Message[]): Message[] {
  return [...messages].sort(
    (a, b) =>
      (a.order?.group ?? a.createdAt) - (b.order?.group ?? b.createdAt) ||
      (a.order?.position ?? 0) - (b.order?.position ?? 0) ||
      ROLE_ORDER[a.role] - ROLE_ORDER[b.role],
  )
}
