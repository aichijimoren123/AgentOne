import { create } from 'zustand'
import * as api from '@/api/endpoints'
import { errorMessage } from '@/api/client'
import type { Shell } from '@/types'

/**
 * The terminals running on the server, by project. Shared so every Terminal tab and the composer's
 * "N Terminal" chip see the same list: a shell opened in one tab is the same shell in another.
 * Kept outside React so switching chats does not throw the list away.
 */

type ShellListState = {
  byProject: Record<string, Shell[]>
  /** Why a project's last load failed, if it did. */
  errors: Record<string, string | null>
  /** Reads a project's terminals and remembers them. */
  load: (projectId: string) => Promise<void>
  /** Replaces the one shell the server just changed (resize, exit). */
  put: (shell: Shell) => void
  /** Forgets one shell: closed here or on another device. */
  remove: (id: string) => void
  /** Drops everything: a `hello` on the global stream means it may all be stale. */
  reset: () => void
}

export const useShells = create<ShellListState>((set) => ({
  byProject: {},
  errors: {},

  load: async (projectId) => {
    try {
      const shells = await api.listShells(projectId)
      set((state) => ({
        byProject: { ...state.byProject, [projectId]: shells },
        errors: { ...state.errors, [projectId]: null },
      }))
    } catch (error) {
      set((state) => ({
        errors: { ...state.errors, [projectId]: errorMessage(error, 'Could not list terminals.') },
      }))
    }
  },

  put: (shell) =>
    set((state) => {
      const list = state.byProject[shell.projectId] ?? []
      const at = list.findIndex((item) => item.id === shell.id)
      const next = at < 0 ? [...list, shell] : list.map((item) => (item.id === shell.id ? shell : item))
      return { byProject: { ...state.byProject, [shell.projectId]: next } }
    }),

  remove: (id) =>
    set((state) => {
      const byProject: Record<string, Shell[]> = {}
      for (const [projectId, list] of Object.entries(state.byProject)) {
        byProject[projectId] = list.filter((shell) => shell.id !== id)
      }
      return { byProject }
    }),

  reset: () => set({ byProject: {}, errors: {} }),
}))
