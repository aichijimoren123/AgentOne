import type { ServerEvent } from './types.ts'

type Listener = (event: ServerEvent) => void

export function createHub() {
  const rooms = new Map<string, Set<Listener>>()

  return {
    publish(sessionId: string, event: ServerEvent) {
      const listeners = rooms.get(sessionId)
      if (!listeners) return
      for (const listener of listeners) listener(event)
    },
    subscribe(sessionId: string, listener: Listener) {
      let listeners = rooms.get(sessionId)
      if (!listeners) {
        listeners = new Set()
        rooms.set(sessionId, listeners)
      }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0) rooms.delete(sessionId)
      }
    },
  }
}

export type Hub = ReturnType<typeof createHub>
