import { create } from 'zustand'
import * as api from '@/api/endpoints'
import type { PanelScope } from '@/api/endpoints'
import { errorMessage } from '@/api/client'
import type { FileEntry } from '@/types'

/**
 * Folder listings behind the side panel's file tree, loaded one folder at a time as they open.
 * Kept outside React so switching tabs or closing the panel does not throw them away.
 */

export type FolderState = {
  entries: FileEntry[]
  truncated: boolean
  loading: boolean
  error: string | null
}

type FileTreeState = {
  /** By panel key, then folder path (`''` is the project folder). */
  folders: Record<string, Record<string, FolderState>>
  /** A path the tree should scroll to, set when a breadcrumb or a search result points at it. */
  target: { key: string; path: string; nonce: number } | null
  /** Lists a folder unless it is listed already (or `force`). */
  load: (key: string, scope: PanelScope, path: string, force?: boolean) => Promise<void>
  /** Re-lists every folder loaded so far and drops the server's search cache. */
  refresh: (key: string, scope: PanelScope) => Promise<void>
  scrollTo: (key: string, path: string) => void
}

export const useFileTree = create<FileTreeState>((set, get) => {
  const put = (key: string, path: string, folder: FolderState) =>
    set((state) => ({ folders: { ...state.folders, [key]: { ...state.folders[key], [path]: folder } } }))

  return {
    folders: {},
    target: null,

    load: async (key, scope, path, force = false) => {
      const existing = get().folders[key]?.[path]
      if (existing && (existing.loading || !force)) return
      put(key, path, {
        entries: existing?.entries ?? [],
        truncated: existing?.truncated ?? false,
        loading: true,
        error: null,
      })
      try {
        const listing = await api.listProjectFiles(scope, path)
        put(key, path, { entries: listing.entries, truncated: listing.truncated, loading: false, error: null })
      } catch (error) {
        put(key, path, {
          entries: [],
          truncated: false,
          loading: false,
          error: errorMessage(error, 'Could not read this folder.'),
        })
      }
    },

    refresh: async (key, scope) => {
      await api.refreshProjectFiles(scope).catch(() => {})
      const loaded = Object.keys(get().folders[key] ?? {})
      await Promise.all((loaded.length ? loaded : ['']).map((path) => get().load(key, scope, path, true)))
      // Folders that are gone answer with an error; drop them rather than show it.
      set((state) => {
        const folders = { ...state.folders[key] }
        for (const [path, folder] of Object.entries(folders)) if (path && folder.error) delete folders[path]
        return { folders: { ...state.folders, [key]: folders } }
      })
    },

    scrollTo: (key, path) => set({ target: { key, path, nonce: Date.now() } }),
  }
})
