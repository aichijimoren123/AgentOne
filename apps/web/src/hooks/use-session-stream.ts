import { useEffect, useLayoutEffect, useRef } from 'react'
import { HISTORY_PAGE_LIMIT, listSessionMessages, sessionStreamUrl } from '@/api/endpoints'
import { openEventStream } from '@/lib/event-stream'
import { mergeRestAndLive, transcriptGap, type LiveFrame } from '@/lib/transcript'
import type { HistoryPageInfo, Message, Session } from '@/types'

/** One reply's rows, replaced whole. `preparing` is the tool whose arguments the model is writing right now. */
export type ProjectionFrame = { sourceId: string; messages: Message[]; retractedIds: string[]; preparing?: string }

export type SessionStreamHandlers = {
  onSnapshot: (sessionId: string, session: Session, messages: Message[], page?: HistoryPageInfo) => void
  onMessage: (sessionId: string, message: Message) => void
  /** A row went away: a queued message its sender withdrew, or one a stop left unsent. */
  onRemoved: (sessionId: string, messageId: string) => void
  onToken: (sessionId: string, messageId: string, delta: string) => void
  onProjection: (sessionId: string, event: ProjectionFrame) => void
  onSession: (session: Session) => void
  /** The stream opened, or opened again after a drop: what was only said on it may be stale. */
  onReady?: () => void
  onError?: (error: unknown) => void
}

/**
 * Opens a chat: a gzip-able REST summary page first, then a live stream for what happens after.
 * Events that arrive during the page request are buffered and merged so none are dropped.
 */
export function useSessionStream(sessionId: string | null, handlers: SessionStreamHandlers) {
  const handlersRef = useRef(handlers)
  useLayoutEffect(() => {
    handlersRef.current = handlers
  })

  useEffect(() => {
    if (!sessionId) return
    const id = sessionId
    let cancelled = false
    let live = false
    const queued: { type: string; data: unknown }[] = []
    const known = new Set<string>()
    let gapCursor: string | null = null
    let filling = false

    const apply = (type: string, data: unknown) => {
      const handlers = handlersRef.current
      switch (type) {
        case 'ready': {
          const ready = data as { session?: Session; head?: string | null }
          handlers.onReady?.()
          if (ready.session?.id === id) handlers.onSession(ready.session)
          if (ready.head && !known.has(ready.head)) void fillGap()
          return
        }
        case 'snapshot': {
          const snapshot = data as { session: Session; messages: Message[]; page?: HistoryPageInfo }
          if (snapshot.session.id === id) {
            handlers.onSnapshot(id, snapshot.session, snapshot.messages, snapshot.page)
            note(snapshot.messages)
          }
          return
        }
        case 'upsert': {
          const message = (data as { message: Message }).message
          known.add(message.id)
          return handlers.onMessage(id, message)
        }
        case 'token': {
          const token = data as { messageId: string; delta: string }
          return handlers.onToken(id, token.messageId, token.delta)
        }
        case 'projection':
          return handlers.onProjection(id, data as ProjectionFrame)
        case 'removed':
          return handlers.onRemoved(id, (data as { messageId: string }).messageId)
        case 'session':
          return handlers.onSession((data as { session: Session }).session)
      }
    }

    function note(messages: Message[]) {
      for (const message of messages) known.add(message.id)
      const newest = messages.at(-1)
      if (newest) gapCursor = newest.id
    }

    async function fillGap() {
      if (filling || cancelled) return
      filling = true
      try {
        const page = await listSessionMessages(
          id,
          gapCursor
            ? {
                limit: HISTORY_PAGE_LIMIT,
                cursor: gapCursor,
                direction: 'after',
                view: 'summary',
                toolView: 'notLoaded',
              }
            : { limit: HISTORY_PAGE_LIMIT, view: 'summary', toolView: 'notLoaded' },
        )
        if (cancelled) return
        for (const message of page.messages) {
          if (!known.has(message.id)) handlersRef.current.onMessage(id, message)
          known.add(message.id)
        }
        const newest = page.messages.at(-1)
        if (newest) gapCursor = newest.id
      } catch (error) {
        if (!cancelled) handlersRef.current.onError?.(error)
      } finally {
        filling = false
      }
    }

    const unsubscribe = openEventStream(
      sessionStreamUrl(id),
      ['ready', 'snapshot', 'upsert', 'token', 'projection', 'session', 'removed'],
      (type, data) => {
        if (!live) queued.push({ type, data })
        else apply(type, data)
      },
    )

    void (async () => {
      try {
        const page = await listSessionMessages(id, {
          limit: HISTORY_PAGE_LIMIT,
          direction: 'before',
          view: 'summary',
          toolView: 'notLoaded',
        })
        if (cancelled) return
        const buffered = queued.splice(0, queued.length).flatMap((event) => {
          const frame = liveFrame(id, event.type, event.data)
          return frame ? [frame] : []
        })
        const merged = mergeRestAndLive(page.messages, buffered)
        handlersRef.current.onSnapshot(id, page.session, merged.messages, page.page)
        note(merged.messages)
        if (merged.session && merged.session.id === id) handlersRef.current.onSession(merged.session)
        live = true
        for (const event of queued.splice(0, queued.length)) apply(event.type, event.data)
        if (transcriptGap(merged.messages, merged.head)) await fillGap()
      } catch (error) {
        if (cancelled) return
        const snapshot = queued.find((event) => event.type === 'snapshot')
        if (snapshot) {
          live = true
          apply(snapshot.type, snapshot.data)
          for (const event of queued.splice(0, queued.length)) {
            if (event !== snapshot) apply(event.type, event.data)
          }
          return
        }
        handlersRef.current.onError?.(error)
      }
    })()

    return () => {
      cancelled = true
      unsubscribe()
    }
  }, [sessionId])
}

function liveFrame(sessionId: string, type: string, data: unknown): LiveFrame | null {
  switch (type) {
    case 'ready': {
      const ready = data as { head?: string | null; session?: Session }
      return { type: 'ready', head: ready.head ?? null, session: ready.session }
    }
    case 'upsert':
      return { type: 'upsert', message: (data as { message: Message }).message }
    case 'removed':
      return { type: 'removed', messageId: (data as { messageId: string }).messageId }
    case 'token': {
      const token = data as { messageId: string; delta: string }
      return { type: 'token', sessionId, messageId: token.messageId, delta: token.delta }
    }
    case 'projection': {
      const event = data as { sourceId: string; messages: Message[]; retractedIds: string[] }
      return {
        type: 'projection',
        sourceId: event.sourceId,
        messages: event.messages,
        retractedIds: event.retractedIds,
      }
    }
    case 'session':
      return { type: 'session', session: (data as { session: Session }).session }
    case 'snapshot':
      return { type: 'snapshot', ...(data as { session: Session; messages: Message[]; page?: HistoryPageInfo }) }
    default:
      return null
  }
}
