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
 * Filenames each turn wrote, for the cards and the Changes tab's Turns menu.
 * Loaded when the chat opens. The request does not run git; the panel loads diffs itself.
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
