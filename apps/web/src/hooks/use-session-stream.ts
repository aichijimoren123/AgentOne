import { useEffect, useLayoutEffect, useRef } from 'react'
import { sessionStreamUrl } from '@/api/endpoints'
import { openEventStream } from '@/lib/event-stream'
import type { HistoryPageInfo, Message, Session } from '@/types'

export type SessionStreamHandlers = {
  onSnapshot: (sessionId: string, session: Session, messages: Message[], page?: HistoryPageInfo) => void
  onMessage: (sessionId: string, message: Message) => void
  onToken: (sessionId: string, messageId: string, delta: string) => void
  onProjection: (sessionId: string, event: { sourceId: string; messages: Message[]; retractedIds: string[] }) => void
  onSession: (session: Session) => void
}

/**
 * Subscribes to the server's SSE stream for one session. Every (re)connect starts with a
 * fresh snapshot, so reconnecting after a silent drop is enough to resync.
 */
export function useSessionStream(sessionId: string | null, handlers: SessionStreamHandlers) {
  const handlersRef = useRef(handlers)
  useLayoutEffect(() => {
    handlersRef.current = handlers
  })

  useEffect(() => {
    if (!sessionId) return
    const id = sessionId
    // The server names message events "upsert" because "message" is EventSource's default type.
    return openEventStream(
      sessionStreamUrl(id),
      ['snapshot', 'upsert', 'token', 'projection', 'session'],
      (type, data) => {
        const handlers = handlersRef.current
        switch (type) {
          case 'snapshot': {
            const snapshot = data as { session: Session; messages: Message[]; page?: HistoryPageInfo }
            if (snapshot.session.id === id) handlers.onSnapshot(id, snapshot.session, snapshot.messages, snapshot.page)
            return
          }
          case 'upsert':
            return handlers.onMessage(id, (data as { message: Message }).message)
          case 'token': {
            const token = data as { messageId: string; delta: string }
            return handlers.onToken(id, token.messageId, token.delta)
          }
          case 'projection':
            return handlers.onProjection(id, data as { sourceId: string; messages: Message[]; retractedIds: string[] })
          case 'session':
            return handlers.onSession((data as { session: Session }).session)
        }
      },
    )
  }, [sessionId])
}
