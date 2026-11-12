import { useEffect, useMemo, useRef, type ReactNode } from 'react'
import { GLOBAL_EVENTS_URL } from '@/api/endpoints'
import { openEventStream } from '@/lib/event-stream'
import { EventsContext, type EventsContextValue, type StreamEvent } from './events-context'

const TYPES: StreamEvent['type'][] = ['hello', 'session', 'session-deleted', 'devices', 'projects', 'models', 'wake-policy', 'schedules', 'wakes', 'webhooks', 'tasks']

/** One connection to the global stream for the whole app; components subscribe to it. */
export function EventsProvider({ children }: { children: ReactNode }) {
  const listeners = useRef(new Set<(event: StreamEvent) => void>())

  useEffect(
    () =>
      openEventStream(GLOBAL_EVENTS_URL, TYPES, (type, data) => {
        const event = (type === 'hello' ? { type } : data) as StreamEvent
        for (const listener of listeners.current) listener(event)
      }),
    [],
  )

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
