import { useCallback } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { localId } from '@/lib/id'
import { formatFileSize, MAX_FILE_BYTES, MAX_FILES } from '@/lib/attachments'
import { EMPTY_FILE_DRAFTS, useComposerDrafts } from '@/state/composer-draft-store'
import type { FileDraft, Upload } from '@/types'

/** Progress is drawn in steps of this, so an upload redraws the composer a hundred times at most. */
const PROGRESS_STEP = 0.01

/** Uploads on their way, by draft id, so removing one stops it. */
const inFlight = new Map<string, AbortController>()

/**
 * Files waiting in a composer (docs/plan/file-attachments.md §6), scoped per session draft key.
 * Each one uploads as soon as it is picked, so sending only names the upload ids. Removing a draft
 * discards its upload; one that fails stays with its reason.
 */
export function useFileDrafts(draftKey: string, onError: (key: string, message: string) => void) {
  const files = useComposerDrafts((state) => state.files[draftKey] ?? EMPTY_FILE_DRAFTS)

  const add = useCallback(
    (picked: File[], key: string = draftKey) => {
      if (picked.length === 0) return
      const store = useComposerDrafts.getState()
      const current = store.files[key] ?? EMPTY_FILE_DRAFTS
      const room = MAX_FILES - current.length
      if (picked.length > room) onError(key, `Attach at most ${MAX_FILES} files.`)
      const drafts = picked.slice(0, Math.max(0, room)).map((file): FileDraft => {
        const tooBig = file.size > MAX_FILE_BYTES
        const empty = file.size === 0
        return {
          id: localId('file'),
          name: file.name || 'file',
          size: file.size,
          mimeType: file.type,
          state: tooBig || empty ? 'error' : 'uploading',
          upload: null,
          error: tooBig ? 'Each file must be under 50 MB.' : empty ? 'The file is empty.' : null,
          blob: tooBig || empty ? null : file,
        }
      })
      store.setFiles(key, (list) => [...list, ...drafts])
      for (const draft of drafts) if (draft.blob) void upload(key, draft, draft.blob)
    },
    [draftKey, onError],
  )

  const remove = useCallback(
    (id: string, key: string = draftKey) => {
      const store = useComposerDrafts.getState()
      const gone = filesOf(key).find((item) => item.id === id)
      inFlight.get(id)?.abort()
      if (gone?.upload) void api.discardUpload(gone.upload.id).catch(() => {})
      store.setFiles(key, (list) => list.filter((item) => item.id !== id))
    },
    [draftKey],
  )

  /** Uploads one that failed again, from where it stopped. */
  const retry = useCallback(
    (id: string, key: string = draftKey) => {
      const draft = filesOf(key).find((item) => item.id === id)
      if (draft?.blob && canRetryFile(draft)) void upload(key, draft, draft.blob)
    },
    [draftKey],
  )

  /** Sent: the drafts leave the box, their uploads now belong to the message. */
  const clear = useCallback(
    (key: string = draftKey) => useComposerDrafts.getState().setFiles(key, () => []),
    [draftKey],
  )

  /** Puts drafts back after a failed send, or files a queued message handed back, after what is there. */
  const restore = useCallback(
    (drafts: FileDraft[], key: string = draftKey) => {
      if (drafts.length === 0) return
      useComposerDrafts.getState().setFiles(key, (current) => {
        const known = new Set(current.map((item) => item.upload?.id).filter(Boolean))
        return [...current, ...drafts.filter((item) => !item.upload || !known.has(item.upload.id))]
      })
    },
    [draftKey],
  )

  const ready = files.flatMap((item) => (item.state === 'done' && item.upload ? [item.upload] : []))
  const uploading = files.some((item) => item.state === 'uploading')
  return { files, ready, uploading, add, remove, retry, clear, restore }
}

/** Failed on the way, not because of the file: trying again can work. */
export function canRetryFile(draft: FileDraft) {
  return draft.state === 'error' && Boolean(draft.blob)
}

function filesOf(key: string) {
  return useComposerDrafts.getState().files[key] ?? EMPTY_FILE_DRAFTS
}

/** Changes one draft. False when it is gone: removed, or its chat deleted. */
function patch(key: string, id: string, change: Partial<FileDraft>) {
  if (!filesOf(key).some((item) => item.id === id)) return false
  useComposerDrafts
    .getState()
    .setFiles(key, (list) => list.map((item) => (item.id === id ? { ...item, ...change } : item)))
  return true
}

async function upload(key: string, draft: FileDraft, blob: Blob) {
  const { id, name } = draft
  const controller = new AbortController()
  inFlight.set(id, controller)
  patch(key, id, { state: 'uploading', progress: 0, waiting: false, error: null })
  let shown = 0
  try {
    const sent = await api.uploadFile(blob, name, {
      signal: controller.signal,
      onProgress: (fraction) => {
        // Back a little after a dropped part is not worth showing.
        if (fraction < shown + PROGRESS_STEP) return
        shown = fraction
        patch(key, id, { progress: fraction })
      },
      onWaiting: (waiting) => patch(key, id, { waiting }),
    })
    const change = { state: 'done', upload: sent, size: sent.size, blob: null } as const
    // Its chat was deleted meanwhile: nobody will send it.
    if (!patch(key, id, change)) void api.discardUpload(sent.id).catch(() => {})
  } catch (reason) {
    if (controller.signal.aborted) return
    patch(key, id, { state: 'error', error: errorMessage(reason, 'Could not upload this file.') })
  } finally {
    if (inFlight.get(id) === controller) inFlight.delete(id)
  }
}

/** A file a queued message handed back, as a draft that is already uploaded. */
export function draftOfUpload(upload: Upload): FileDraft {
  return {
    id: localId('file'),
    name: upload.name,
    size: upload.size,
    mimeType: upload.mimeType,
    state: 'done',
    upload,
    error: null,
  }
}

/** Shown under a file card's name. */
export function fileDraftDetail(draft: FileDraft) {
  if (draft.state === 'error') return draft.error ?? 'Could not upload this file.'
  if (draft.state === 'uploading') {
    if (draft.waiting) return 'Reconnecting…'
    const percent = Math.floor((draft.progress ?? 0) * 100)
    return percent > 0 ? `Uploading ${Math.min(99, percent)}%` : 'Uploading…'
  }
  return formatFileSize(draft.size)
}
