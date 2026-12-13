import { useEffect, useState } from 'react'
import type { FileDiffMetadata } from '@pierre/diffs'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { useServerEvents } from '@/state/events-context'
import type { ChangedFile } from '@/types'

export type TurnRef = { projectId: string; sessionId: string; turnId: string }

export type TurnDiff = {
  /** The turn's files with their line counts, as git sees them now. */
  files: ChangedFile[]
  additions: number
  deletions: number
  /** The project folder inside the repository, to turn a turn's paths into git's. */
  prefix: string
}

export type TurnPatch = {
  /** Parsed diff of each file, by repository-relative path. */
  diffs: Map<string, FileDiffMetadata>
  /** Some files were left out to keep the patch small enough to load. */
  truncated: boolean
}

/**
 * One request's last answer, shared by every component that shows it (the card and the sheet over it) and kept
 * while the chat is open, so a card scrolled back into view or a sheet reopened shows at once without asking
 * again. `stale` is set when a turn in the project ends (or the event stream reconnects): the next look reloads.
 */
type Slot<T> = {
  projectId: string
  value: T | null
  error: string | null
  stale: boolean
  /** Bumped by every invalidation, so an answer that was already on its way is reloaded after it lands. */
  generation: number
  loading: boolean
}

const slots = new Map<string, Slot<unknown>>()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function slotOf<T>(id: string, projectId: string): Slot<T> {
  let slot = slots.get(id) as Slot<T> | undefined
  if (!slot) {
    slot = { projectId, value: null, error: null, stale: true, generation: 0, loading: false }
    slots.set(id, slot as Slot<unknown>)
  }
  return slot
}

/** Loads `id` unless it is fresh or already loading: any number of callers make one request. */
function ensure<T>(id: string, projectId: string, load: () => Promise<T>) {
  const slot = slotOf<T>(id, projectId)
  if (slot.loading || !slot.stale) return
  slot.loading = true
  const started = slot.generation
  load()
    .then((value) => {
      slot.value = value
      slot.error = null
    })
    .catch((reason: unknown) => {
      slot.error = errorMessage(reason, 'Could not read the changes.')
    })
    .finally(() => {
      slot.loading = false
      slot.stale = slot.generation !== started
      emit()
    })
}

/** Something in the project may have changed the files: every answer for it reloads when next shown. */
function invalidateProject(projectId: string | null) {
  for (const slot of slots.values()) {
    if (projectId !== null && slot.projectId !== projectId) continue
    slot.stale = true
    slot.generation++
  }
  emit()
}

/** Re-renders on any answer; marks answers stale when a turn in `projectId` ends or the stream reconnects. */
function useSlots(projectId: string | null) {
  const [version, setVersion] = useState(0)
  useEffect(() => {
    const listener = () => setVersion((n) => n + 1)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])
  useServerEvents((event) => {
    if (!projectId) return
    if (event.type === 'hello') invalidateProject(null)
    if (event.type === 'session' && event.session.projectId === projectId && event.session.status === 'settled') {
      invalidateProject(projectId)
    }
  })
  return version
}

function keyOf(input: TurnRef) {
  return `${input.projectId}|${input.sessionId}|${input.turnId}`
}

function turnQuery(input: TurnRef): api.ChangesQuery {
  return { mode: 'turn', sessionId: input.sessionId, turnId: input.turnId }
}

async function loadList(input: TurnRef): Promise<TurnDiff> {
  const list = await api.listChanges(input.projectId, turnQuery(input))
  if (!list.git) throw new Error('This project is not a git repository.')
  return { files: list.files, additions: list.additions, deletions: list.deletions, prefix: list.prefix }
}

async function loadPatch(input: TurnRef): Promise<TurnPatch> {
  // The parser comes with the diff library, which the card never needs: it loads with the first patch.
  const [patched, { parsePatchFiles }] = await Promise.all([
    api.changesPatch(input.projectId, turnQuery(input)),
    import('@pierre/diffs'),
  ])
  const diffs = new Map<string, FileDiffMetadata>()
  for (const parsed of parsePatchFiles(patched.patch)) {
    for (const file of parsed.files) diffs.set(file.name, file)
  }
  return { diffs, truncated: patched.truncated }
}

/**
 * One chat turn's changed files with their line counts, for the phone card and sheet (DESIGN.md → Phone →
 * Changes). The same turn-mode request the desktop Changes panel makes, asked once however many components show
 * it, and asked again only after something in the project changed.
 */
export function useTurnDiff(input: TurnRef | null) {
  const id = input ? `list|${keyOf(input)}` : null
  const version = useSlots(input?.projectId ?? null)
  useEffect(() => {
    if (input && id) ensure(id, input.projectId, () => loadList(input))
    // `id` stands for `input`; a new object with the same ids is the same request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, version])
  const slot = id ? (slots.get(id) as Slot<TurnDiff> | undefined) : undefined
  return { data: slot?.value ?? null, error: slot?.value ? null : (slot?.error ?? null) }
}

/** The turn's diffs, for the sheet: loaded on their own, so the file list never waits for them. */
export function useTurnPatch(input: TurnRef | null) {
  const id = input ? `patch|${keyOf(input)}` : null
  const version = useSlots(input?.projectId ?? null)
  useEffect(() => {
    if (input && id) ensure(id, input.projectId, () => loadPatch(input))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, version])
  const slot = id ? (slots.get(id) as Slot<TurnPatch> | undefined) : undefined
  return {
    patch: slot?.value ?? null,
    error: slot?.value ? null : (slot?.error ?? null),
    loading: !slot?.value && !slot?.error,
  }
}

/** A turn's path is relative to the project folder; git's may carry the folder's prefix inside the repository. */
export function findFile(data: TurnDiff, path: string) {
  const prefixed = data.prefix ? `${data.prefix}/${path}` : path
  return data.files.find((item) => item.path === path || item.path === prefixed || item.oldPath === path) ?? null
}
