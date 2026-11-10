import { useEffect, useLayoutEffect, useRef } from 'react'
import { sessionStreamUrl } from '@/api/endpoints'
import type { Message, Session } from '@/types'

/** The server pings every 15s. Silence well past that means the connection is dead even if it looks open. */
const STALE_AFTER_MS = 40_000

export type SessionStreamHandlers = {
  onSnapshot: (sessionId: string, session: Session, messages: Message[]) => void
  onMessage: (sessionId: string, message: Message) => void
  onToken: (sessionId: string, messageId: string, delta: string) => void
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
    let source: EventSource | null = null
    let watchdog: ReturnType<typeof setTimeout> | undefined

    const keepAlive = () => {
      clearTimeout(watchdog)
      watchdog = setTimeout(connect, STALE_AFTER_MS)
    }

    function connect() {
      source?.close()
      const next = new EventSource(sessionStreamUrl(id))
      source = next

      next.addEventListener('open', keepAlive)
      next.addEventListener('ping', keepAlive)
      listen<{ session: Session; messages: Message[] }>(next, 'snapshot', keepAlive, (data) => {
        if (data.session.id === id) handlersRef.current.onSnapshot(id, data.session, data.messages)
      })
      // The server names message events "upsert" because "message" is EventSource's default type.
      listen<{ message: Message }>(next, 'upsert', keepAlive, (data) => {
        handlersRef.current.onMessage(id, data.message)
      })
      listen<{ messageId: string; delta: string }>(next, 'token', keepAlive, (data) => {
        handlersRef.current.onToken(id, data.messageId, data.delta)
      })
      listen<{ session: Session }>(next, 'session', keepAlive, (data) => {
        handlersRef.current.onSession(data.session)
      })
      keepAlive()
    }

    connect()
    return () => {
      clearTimeout(watchdog)
      source?.close()
    }
  }, [sessionId])
}

function listen<T>(source: EventSource, type: string, onAny: () => void, handle: (data: T) => void) {
  source.addEventListener(type, (event) => {
    onAny()
    if (!(event instanceof MessageEvent) || typeof event.data !== 'string') return
    try {
      handle(JSON.parse(event.data) as T)
    } catch {
      // Ignore malformed frames; the next snapshot resyncs.
    }
  })
}
