import { useEffect } from 'react'
import { create } from 'zustand'
import * as api from '@/api/endpoints'
import { useServerEvents } from '@/state/events-context'
import type { TurnChanges } from '@/types'

type TurnChangesState = {
  /** By chat id: its turns that wrote files, oldest first. */
  bySession: Record<string, TurnChanges[]>
  load: (sessionId: string) => Promise<void>
}

const useTurnChangesStore = create<TurnChangesState>((set) => ({
  bySession: {},
  load: async (sessionId) => {
    try {
      const turns = await api.listTurnChanges(sessionId)
      set((state) => ({ bySession: { ...state.bySession, [sessionId]: turns } }))
    } catch {
      // Cards are an extra; a chat without them still reads fine.
    }
  },
}))

const EMPTY: TurnChanges[] = []

/**
 * What each turn of a chat wrote, for the "files changed" cards and the Changes tab's Turns menu.
 * Loaded when the chat opens and again whenever one of its turns ends.
 */
export function useTurnChanges(sessionId: string | null) {
  const turns = useTurnChangesStore((state) => (sessionId ? state.bySession[sessionId] : undefined))
  const load = useTurnChangesStore((state) => state.load)

  useEffect(() => {
    if (sessionId) void load(sessionId)
  }, [sessionId, load])

  useServerEvents((event) => {
    if (!sessionId) return
    if (event.type === 'hello') void load(sessionId)
    if (event.type === 'session' && event.session.id === sessionId && event.session.status === 'settled') {
      void load(sessionId)
    }
  })

  return turns ?? EMPTY
}
