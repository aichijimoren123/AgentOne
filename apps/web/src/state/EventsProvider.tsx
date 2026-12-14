import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { globalEventsUrl } from '@/api/endpoints'
import { openEventStream } from '@/lib/event-stream'
import { EventsContext, type EventsContextValue, type StreamEvent } from './events-context'
import { useTerminals } from './terminal-context'

const TYPES: StreamEvent['type'][] = [
  'hello',
  'session',
  'session-deleted',
  'devices',
  'projects',
  'models',
  'plugins',
  'wake-policy',
  'schedules',
  'wakes',
  'webhooks',
  'tasks',
  'terminals',
  'security',
  'shells',
  'worktrees',
]

/**
 * One connection to the global stream for the whole app; components subscribe to it. On a hub with
 * an open host that is that host's stream joined by the hub's own stream (`devices`, `terminals`).
 * On the host list (`!current`) it reuses the hub's stream without opening a duplicate connection.
 */
export function EventsProvider({ children }: { children: ReactNode }) {
  const listeners = useRef(new Set<(event: StreamEvent) => void>())
  const { subscribeHub, hub, current } = useTerminals()
  const currentId = current?.id ?? null
  // A host coming back online gets a fresh stream at once; its `hello` reloads what went stale.
  const shouldOpenTerminalStream = !hub ? true : current !== null && current.online

  useEffect(() => {
    const fanOut = (event: StreamEvent) => {
      for (const listener of listeners.current) listener(event)
    }
    const close = shouldOpenTerminalStream
      ? openEventStream(globalEventsUrl(), TYPES, (type, data) =>
          fanOut((type === 'hello' ? { type } : data) as StreamEvent),
        )
      : () => {}
    const unsubscribe = subscribeHub(fanOut)
    return () => {
      close()
      unsubscribe()
    }
  }, [subscribeHub, shouldOpenTerminalStream, currentId])

  const value = useMemo<EventsContextValue>(
    () => ({
      subscribe(listener) {
        listeners.current.add(listener)
        return () => listeners.current.delete(listener)
      },
    }),
    [],
  )

  return <EventsContext.Provider value={value}>{children}</EventsContext.Provider>
}
