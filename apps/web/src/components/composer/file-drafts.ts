import { useCallback } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { localId } from '@/lib/id'
import { formatFileSize, MAX_FILE_BYTES, MAX_FILES } from '@/lib/attachments'
import { EMPTY_FILE_DRAFTS, useComposerDrafts } from '@/state/composer-draft-store'
import type { FileDraft, Upload } from '@/types'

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
      const drafts = picked.slice(0, Math.max(0, room)).map((file) => {
        const tooBig = file.size > MAX_FILE_BYTES
        const empty = file.size === 0
        const draft: FileDraft = {
          id: localId('file'),
          name: file.name || 'file',
          size: file.size,
          mimeType: file.type,
          state: tooBig || empty ? 'error' : 'uploading',
          upload: null,
          error: tooBig ? 'Each file must be under 50 MB.' : empty ? 'The file is empty.' : null,
        }
        return { draft, file }
      })
      store.setFiles(key, (list) => [...list, ...drafts.map((item) => item.draft)])
      for (const { draft, file } of drafts) {
        if (draft.state !== 'uploading') continue
        api.uploadFile(file).then(
          (upload) => {
            const latest = useComposerDrafts.getState().files[key] ?? EMPTY_FILE_DRAFTS
            // Removed while it was uploading: nobody will send it.
            if (!latest.some((item) => item.id === draft.id)) {
              void api.discardUpload(upload.id).catch(() => {})
              return
            }
            useComposerDrafts
              .getState()
              .setFiles(key, (list) =>
                list.map((item) =>
                  item.id === draft.id ? { ...item, state: 'done', upload, size: upload.size } : item,
                ),
              )
          },
          (reason: unknown) =>
            useComposerDrafts
              .getState()
              .setFiles(key, (list) =>
                list.map((item) =>
                  item.id === draft.id
                    ? { ...item, state: 'error', error: errorMessage(reason, 'Could not upload this file.') }
                    : item,
                ),
              ),
        )
      }
    },
    [draftKey, onError],
  )

  const remove = useCallback(
    (id: string, key: string = draftKey) => {
      const store = useComposerDrafts.getState()
      const current = store.files[key] ?? EMPTY_FILE_DRAFTS
      const gone = current.find((item) => item.id === id)
      if (gone?.upload) void api.discardUpload(gone.upload.id).catch(() => {})
      store.setFiles(key, (list) => list.filter((item) => item.id !== id))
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
  return { files, ready, uploading, add, remove, clear, restore }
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
  if (draft.state === 'uploading') return 'Uploading…'
  return formatFileSize(draft.size)
}
