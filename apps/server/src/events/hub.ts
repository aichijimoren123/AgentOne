import type { GlobalEvent, ServerEvent } from '../types.ts'

type Listener<T> = (event: T) => void
type SubscriberCountListener = (sessionId: string, count: number) => void

export function createRooms<T>(onCountChange?: SubscriberCountListener) {
  const rooms = new Map<string, Set<Listener<T>>>()
  return {
    publish(room: string, event: T) {
      const listeners = rooms.get(room)
      if (!listeners) return
      for (const listener of listeners) listener(event)
    },
    subscribe(room: string, listener: Listener<T>) {
      let listeners = rooms.get(room)
      if (!listeners) {
        listeners = new Set()
        rooms.set(room, listeners)
      }
      listeners.add(listener)
      onCountChange?.(room, listeners.size)
      return () => {
        if (!listeners.delete(listener)) return
        if (listeners.size === 0) rooms.delete(room)
        onCountChange?.(room, listeners.size)
      }
    },
    count(room: string) {
      return rooms.get(room)?.size ?? 0
    },
  }
}

const GLOBAL = 'global'

/**
 * Two kinds of channels: one per chat (tokens, messages, that chat's status) and one global
 * channel every paired browser listens to (chat list, devices, plugins, and models).
 */
export function createHub() {
  const countListeners = new Set<SubscriberCountListener>()
  const sessions = createRooms<ServerEvent>((sessionId, count) => {
    for (const listener of countListeners) listener(sessionId, count)
  })
  const global = createRooms<GlobalEvent>()

  return {
    publish(sessionId: string, event: ServerEvent) {
      sessions.publish(sessionId, event)
      // The sidebar on every device tracks every chat's title and status.
      if (event.type === 'session') global.publish(GLOBAL, event)
    },
    subscribe(sessionId: string, listener: Listener<ServerEvent>) {
      return sessions.subscribe(sessionId, listener)
    },
    subscriberCount(sessionId: string) {
      return sessions.count(sessionId)
    },
    onSessionSubscribers(listener: SubscriberCountListener) {
      countListeners.add(listener)
      return () => {
        countListeners.delete(listener)
      }
    },
    broadcast(event: GlobalEvent) {
      global.publish(GLOBAL, event)
    },
    subscribeGlobal(listener: Listener<GlobalEvent>) {
      return global.subscribe(GLOBAL, listener)
    },
  }
}

export type Hub = ReturnType<typeof createHub>
