import { create } from 'zustand'
import { readStored, writeStored } from '@/lib/storage'
import type { FileDraft, ImageDraft } from '@/types'

/** One localStorage entry per draft, so two tabs editing different chats never overwrite each other. */
export const DRAFT_STORAGE_PREFIX = 'agent-desk.composer-draft:'
/** How long typing pauses before the draft is written; a pagehide or hidden tab writes at once. */
export const DRAFT_WRITE_DELAY_MS = 300
/** Longer drafts stay in memory but are not stored, so one huge paste cannot fill the quota. */
export const MAX_STORED_DRAFT_CHARS = 100_000

export const EMPTY_IMAGE_DRAFTS: ImageDraft[] = []
export const EMPTY_FILE_DRAFTS: FileDraft[] = []

/**
 * Per-chat composer draft key, scoped by host when running behind a hub:
 * - existing session: `${terminalId ?? 'local'}:${sessionId}`
 * - new chat: `${terminalId ?? 'local'}:new`
 *
 * New chats intentionally share one key per host (not per project) so switching the project
 * picker before sending keeps what the user already typed.
 */
export function composerDraftKey(terminalId: string | null, sessionId: string | null): string {
  return `${terminalId ?? 'local'}:${sessionId ?? 'new'}`
}

function storageKeys(): string[] {
  try {
    const keys: string[] = []
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const name = window.localStorage.key(i)
      if (name?.startsWith(DRAFT_STORAGE_PREFIX)) keys.push(name)
    }
    return keys
  } catch {
    return []
  }
}

function removeStored(name: string) {
  try {
    window.localStorage.removeItem(name)
  } catch {
    // Ignore storage errors (private mode, blocked site data).
  }
}

function readStoredTexts(): Record<string, string> {
  const texts: Record<string, string> = {}
  for (const name of storageKeys()) {
    const value = readStored(name)
    if (value) texts[name.slice(DRAFT_STORAGE_PREFIX.length)] = value
  }
  return texts
}

/** Writes one draft now: empty or too long removes the stored copy. */
function persist(key: string, text: string) {
  const name = DRAFT_STORAGE_PREFIX + key
  if (!text || text.length > MAX_STORED_DRAFT_CHARS) removeStored(name)
  else writeStored(name, text)
}

/** Drafts typed but not yet written, by key. */
const pending = new Map<string, ReturnType<typeof setTimeout>>()

function schedulePersist(key: string) {
  const previous = pending.get(key)
  if (previous !== undefined) clearTimeout(previous)
  pending.set(
    key,
    setTimeout(() => {
      pending.delete(key)
      persist(key, useComposerDrafts.getState().texts[key] ?? '')
    }, DRAFT_WRITE_DELAY_MS),
  )
}

function cancelPersist(key: string) {
  const timer = pending.get(key)
  if (timer === undefined) return
  clearTimeout(timer)
  pending.delete(key)
}

/** Writes every pending draft now (leaving the page, hiding the tab, tests). */
export function flushComposerDrafts() {
  const texts = useComposerDrafts.getState().texts
  for (const [key, timer] of pending) {
    clearTimeout(timer)
    persist(key, texts[key] ?? '')
  }
  pending.clear()
}

function revokeImages(images: ImageDraft[] | undefined) {
  if (!images) return
  for (const image of images) URL.revokeObjectURL(image.preview)
}

function without<T>(record: Record<string, T>, key: string): Record<string, T> {
  if (!(key in record)) return record
  const { [key]: _removed, ...rest } = record
  return rest
}

type TextUpdater = string | ((current: string) => string)
type ImagesUpdater = (current: ImageDraft[]) => ImageDraft[]
type FilesUpdater = (current: FileDraft[]) => FileDraft[]

type ComposerDraftState = {
  /** Draft text per `composerDraftKey`, persisted in localStorage (one entry per key). */
  texts: Record<string, string>
  /** Image drafts per `composerDraftKey`, in memory only (blob preview URLs / base64). */
  images: Record<string, ImageDraft[]>
  /** File drafts per `composerDraftKey`, in memory only (uploads are ephemeral). */
  files: Record<string, FileDraft[]>

  setText: (key: string, next: TextUpdater) => void
  setImages: (key: string, update: ImagesUpdater) => void
  setFiles: (key: string, update: FilesUpdater) => void
  /** Drops a deleted chat's draft and revokes any preview URLs. */
  removeDraft: (key: string) => void
  /** Clears text, images, and files for one key. */
  clearDraft: (key: string, options?: { revoke?: boolean }) => void
  /**
   * Forgets drafts of this host's chats that are gone (deleted while this browser was closed or offline).
   * `sessionIds` must be the host's full chat list; the new-chat draft is always kept.
   */
  prune: (terminalId: string | null, sessionIds: Iterable<string>) => void
  /** Reloads stored text drafts (another tab, tests). */
  hydrate: () => void
  /** Clears all in-memory and stored drafts, revoking preview URLs (primarily for tests). */
  resetAll: () => void
}

/**
 * Per-session composer drafts kept outside React so switching chats (or unmounting the phone
 * chat page) keeps unsent text and attachments, and typing never re-renders the whole chat tree.
 */
export const useComposerDrafts = create<ComposerDraftState>((set, get) => ({
  texts: readStoredTexts(),
  images: {},
  files: {},

  setText: (key, next) => {
    const current = get().texts[key] ?? ''
    const resolved = typeof next === 'function' ? next(current) : next
    if (resolved === current) return
    set((state) => ({
      texts: resolved === '' ? without(state.texts, key) : { ...state.texts, [key]: resolved },
    }))
    // Clearing (a send) is written at once, so a reload right after does not bring the message back.
    if (resolved === '') {
      cancelPersist(key)
      persist(key, '')
    } else {
      schedulePersist(key)
    }
  },

  setImages: (key, update) => {
    set((state) => {
      const current = state.images[key] ?? EMPTY_IMAGE_DRAFTS
      const next = update(current)
      if (next === current) return state
      return { images: next.length === 0 ? without(state.images, key) : { ...state.images, [key]: next } }
    })
  },

  setFiles: (key, update) => {
    set((state) => {
      const current = state.files[key] ?? EMPTY_FILE_DRAFTS
      const next = update(current)
      if (next === current) return state
      return { files: next.length === 0 ? without(state.files, key) : { ...state.files, [key]: next } }
    })
  },

  removeDraft: (key) => {
    get().clearDraft(key, { revoke: true })
  },

  clearDraft: (key, options) => {
    const state = get()
    if (options?.revoke !== false) revokeImages(state.images[key])
    cancelPersist(key)
    persist(key, '')
    if (!(key in state.texts) && !(key in state.images) && !(key in state.files)) return
    set((current) => ({
      texts: without(current.texts, key),
      images: without(current.images, key),
      files: without(current.files, key),
    }))
  },

  prune: (terminalId, sessionIds) => {
    const prefix = composerDraftKey(terminalId, '')
    const keep = new Set([...sessionIds].map((id) => composerDraftKey(terminalId, id)))
    keep.add(composerDraftKey(terminalId, null))
    const state = get()
    const known = new Set([
      ...Object.keys(state.texts),
      ...Object.keys(state.images),
      ...Object.keys(state.files),
      ...storageKeys().map((name) => name.slice(DRAFT_STORAGE_PREFIX.length)),
    ])
    for (const key of known) {
      if (key.startsWith(prefix) && !keep.has(key)) state.removeDraft(key)
    }
  },

  hydrate: () => {
    // Keep what this tab is typing right now; everything else comes from storage.
    const typing = get().texts
    const texts = readStoredTexts()
    for (const key of pending.keys()) {
      if (typing[key]) texts[key] = typing[key]
      else delete texts[key]
    }
    set({ texts })
  },

  resetAll: () => {
    for (const timer of pending.values()) clearTimeout(timer)
    pending.clear()
    for (const list of Object.values(get().images)) revokeImages(list)
    for (const name of storageKeys()) removeStored(name)
    set({ texts: {}, images: {}, files: {} })
  },
}))

if (typeof window !== 'undefined') {
  // Leaving the page or hiding the tab writes what is still waiting on the debounce.
  window.addEventListener('pagehide', flushComposerDrafts)
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flushComposerDrafts()
  })
  // Another tab changed a draft: take it, unless this tab is mid-edit on the same one.
  window.addEventListener('storage', (event) => {
    if (event.key === null) {
      useComposerDrafts.getState().hydrate()
      return
    }
    if (!event.key.startsWith(DRAFT_STORAGE_PREFIX)) return
    const key = event.key.slice(DRAFT_STORAGE_PREFIX.length)
    if (pending.has(key)) return
    useComposerDrafts.setState((state) => ({
      texts: event.newValue ? { ...state.texts, [key]: event.newValue } : without(state.texts, key),
    }))
  })
}
