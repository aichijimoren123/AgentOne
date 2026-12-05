// Pure helpers for merging server events into client state.

import type { HistoryPageInfo, Message, MessageRole, Session } from '../types'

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
  next[index] = mergeLoaded(messages[index], message)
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
 * A snapshot with no page (or a page that reaches the start of the transcript) replaces the list.
 * A recent page keeps older messages already loaded above it, and does not throw away a body the
 * reader has already expanded.
 */
export function mergeSnapshot(
  current: Message[],
  snapshot: Message[],
  page?: Pick<HistoryPageInfo, 'nextCursor'>,
): Message[] {
  const incoming = snapshot.map((message) =>
    mergeLoaded(
      current.find((item) => item.id === message.id),
      message,
    ),
  )
  if (!page?.nextCursor) return incoming
  if (incoming.length === 0) return current
  const oldest = incoming.reduce((left, right) => (compareMessages(left, right) <= 0 ? left : right))
  const ids = new Set(incoming.map((message) => message.id))
  const older = current.filter((message) => !ids.has(message.id) && compareMessages(message, oldest) < 0)
  return [...older, ...incoming]
}

/** Messages from an older page, in front of the ones already on screen. */
export function prependMessages(current: Message[], older: Message[]): Message[] {
  const ids = new Set(current.map((message) => message.id))
  return [...older.filter((message) => !ids.has(message.id)), ...current]
}

/** A later summary must not replace a body that was already loaded in full. */
function mergeLoaded(local: Message | undefined, incoming: Message): Message {
  if (!local) return incoming
  const incomingPartial = incoming.body === 'notLoaded' || incoming.truncated === true
  const localFull = local.body === 'full' || (local.truncated !== true && local.body !== 'notLoaded')
  if (incomingPartial && localFull && local.content.length >= incoming.content.length) {
    return {
      ...incoming,
      content: local.content,
      toolInput: local.toolInput ?? incoming.toolInput,
      body: 'full',
      truncated: false,
    }
  }
  return incoming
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
  return [...messages].sort(compareMessages)
}

function compareMessages(a: Message, b: Message): number {
  return (
    (a.order?.group ?? a.createdAt) - (b.order?.group ?? b.createdAt) ||
    (a.order?.position ?? 0) - (b.order?.position ?? 0) ||
    ROLE_ORDER[a.role] - ROLE_ORDER[b.role]
  )
}
