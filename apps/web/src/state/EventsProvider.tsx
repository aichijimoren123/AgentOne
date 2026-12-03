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
]

/**
 * One connection to the global stream for the whole app; components subscribe to it. On a hub that
 * is the current terminal's stream, joined by the hub's own (devices, terminals).
 */
export function EventsProvider({ children }: { children: ReactNode }) {
  const listeners = useRef(new Set<(event: StreamEvent) => void>())
  const { subscribeHub, current } = useTerminals()
  // A terminal coming back online gets a fresh stream at once; its `hello` reloads what went stale.
  const online = current?.online ?? true

  useEffect(() => {
    const fanOut = (event: StreamEvent) => {
      for (const listener of listeners.current) listener(event)
    }
    const close = online
      ? openEventStream(globalEventsUrl(), TYPES, (type, data) =>
          fanOut((type === 'hello' ? { type } : data) as StreamEvent),
        )
      : () => {}
    const unsubscribe = subscribeHub(fanOut)
    return () => {
      close()
      unsubscribe()
    }
  }, [subscribeHub, online])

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
