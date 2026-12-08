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
 * Reconciles a fresh SSE snapshot against the transcript already on screen:
 * - A full snapshot (or a page reaching the start) replaces the list and clears `nextCursor`.
 * - A recent page that overlaps the loaded transcript keeps older paged rows, preserves any
 *   already-expanded full bodies, and preserves the existing `nextCursor` (never resetting it
 *   back to the tail page's cursor on reconnect).
 * - If so many messages arrived offline that the new page no longer overlaps the old transcript,
 *   drops the disconnected prefix and resets `nextCursor` to `page.nextCursor` so no silent gap forms.
 */
export function reconcileSnapshot(
  current: Message[],
  currentNextCursor: string | null,
  snapshot: Message[],
  page?: Pick<HistoryPageInfo, 'nextCursor'>,
): { messages: Message[]; nextCursor: string | null } {
  const byId = new Map(current.map((item) => [item.id, item]))
  const incoming = snapshot.map((message) => mergeLoaded(byId.get(message.id), message))
  if (!page?.nextCursor) return { messages: incoming, nextCursor: null }
  if (incoming.length === 0) return { messages: current, nextCursor: currentNextCursor }

  const oldest = incoming.reduce((left, right) => (compareMessages(left, right) <= 0 ? left : right))
  const ids = new Set(incoming.map((message) => message.id))
  const overlaps = current.some((message) => ids.has(message.id) || compareMessages(message, oldest) >= 0)
  if (!overlaps) return { messages: incoming, nextCursor: page.nextCursor }

  const older = current.filter((message) => !ids.has(message.id) && compareMessages(message, oldest) < 0)
  return {
    messages: older.length > 0 ? [...older, ...incoming] : incoming,
    nextCursor: older.length > 0 ? currentNextCursor : page.nextCursor,
  }
}

export function mergeSnapshot(
  current: Message[],
  snapshot: Message[],
  page?: Pick<HistoryPageInfo, 'nextCursor'>,
): Message[] {
  return reconcileSnapshot(current, page?.nextCursor ?? null, snapshot, page).messages
}

/** Messages from an older page, in front of the ones already on screen. */
export function prependMessages(current: Message[], older: Message[]): Message[] {
  const ids = new Set(current.map((message) => message.id))
  return [...older.filter((message) => !ids.has(message.id)), ...current]
}

/**
 * A later summary must not replace a completed body that was already loaded in full.
 * Streaming/pending rows are never treated as a completed full body (a tool or reply may have
 * grown far past the summary cap while disconnected), and a summary whose prefix diverged from
 * local content indicates a server-side rewrite and wins.
 */
function mergeLoaded(local: Message | undefined, incoming: Message): Message {
  if (!local) return incoming
  const incomingPartial = incoming.body === 'notLoaded' || incoming.truncated === true
  const bothComplete = local.status === 'complete' && incoming.status === 'complete'
  const localFull = local.body === 'full' || (local.truncated !== true && local.body !== 'notLoaded')
  const samePrefix = incoming.body === 'notLoaded' || local.content.startsWith(incoming.content)
  if (incomingPartial && bothComplete && localFull && samePrefix && local.content.length >= incoming.content.length) {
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

export type LiveFrame =
  | { type: 'ready'; head: string | null; session?: Session }
  | { type: 'upsert'; message: Message }
  /** A row taken away: a queued message withdrawn, or left unsent by a stop. */
  | { type: 'removed'; messageId: string }
  | { type: 'token'; sessionId: string; messageId: string; delta: string }
  | { type: 'projection'; sourceId: string; messages: Message[]; retractedIds: string[] }
  | { type: 'session'; session: Session }
  | { type: 'snapshot'; session: Session; messages: Message[]; page?: HistoryPageInfo }

/**
 * Applies live events that arrived while the REST page was in flight.
 * `head` is the newest id the stream saw; the caller fetches a gap when it is not in `messages`.
 */
export function mergeRestAndLive(
  messages: Message[],
  frames: LiveFrame[],
): {
  messages: Message[]
  head: string | null
  session: Session | null
} {
  let next = messages
  let head: string | null = null
  let session: Session | null = null
  for (const frame of frames) {
    switch (frame.type) {
      case 'ready':
        head = frame.head
        if (frame.session) session = frame.session
        break
      case 'session':
        session = frame.session
        break
      case 'upsert':
        next = upsertMessage(next, frame.message)
        break
      case 'removed':
        next = next.filter((message) => message.id !== frame.messageId)
        break
      case 'token':
        next = appendToken(next, frame.sessionId, frame.messageId, frame.delta)
        break
      case 'projection':
        next = replaceProjection(next, frame)
        break
      case 'snapshot':
        next = mergeSnapshot(next, frame.messages, frame.page)
        session = frame.session
        break
    }
  }
  return { messages: next, head, session }
}

/**
 * When the stream's newest id is not on the page, the id to pass as `cursor` with `direction=after`.
 * `null` means the page already includes it. `'reload'` means the page was empty.
 */
export function transcriptGap(messages: Message[], head: string | null): string | null | 'reload' {
  if (!head || messages.some((message) => message.id === head)) return null
  return messages.at(-1)?.id ?? 'reload'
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
