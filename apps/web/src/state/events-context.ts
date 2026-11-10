import { createContext, useContext, useEffect, useLayoutEffect, useRef } from 'react'
import type { GlobalEvent } from '@/types'

/** `hello` arrives on every (re)connect: anything cached from before it may be stale. */
export type StreamEvent = GlobalEvent | { type: 'hello' }

export type EventsContextValue = {
  subscribe: (listener: (event: StreamEvent) => void) => () => void
}

export const EventsContext = createContext<EventsContextValue | null>(null)

/** Calls `handler` for every event on the global stream while the component is mounted. */
export function useServerEvents(handler: (event: StreamEvent) => void) {
  const value = useContext(EventsContext)
  if (!value) throw new Error('useServerEvents must be used inside <EventsProvider>')
  const handlerRef = useRef(handler)
  useLayoutEffect(() => {
    handlerRef.current = handler
  })
  const { subscribe } = value
  useEffect(() => subscribe((event) => handlerRef.current(event)), [subscribe])
}
