import { useCallback, useRef, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { localId } from '@/lib/id'
import { formatFileSize, MAX_FILE_BYTES, MAX_FILES } from '@/lib/attachments'
import type { FileDraft, Upload } from '@/types'

/**
 * Files waiting in a composer (docs/plan/file-attachments.md §6). Each one uploads as soon as it is picked, so
 * sending only names the upload ids. Removing a draft discards its upload; one that fails stays with its reason.
 */
export function useFileDrafts(onError: (message: string) => void) {
  const [files, setFilesState] = useState<FileDraft[]>([])
  // The latest list, for the callbacks: uploads start and finish outside React's updaters, which must stay pure.
  const latest = useRef<FileDraft[]>([])
  const setFiles = useCallback((next: (current: FileDraft[]) => FileDraft[]) => {
    latest.current = next(latest.current)
    setFilesState(latest.current)
  }, [])

  const add = useCallback(
    (picked: File[]) => {
      if (picked.length === 0) return
      const room = MAX_FILES - latest.current.length
      if (picked.length > room) onError(`Attach at most ${MAX_FILES} files.`)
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
      setFiles((current) => [...current, ...drafts.map((item) => item.draft)])
      for (const { draft, file } of drafts) {
        if (draft.state !== 'uploading') continue
        api.uploadFile(file).then(
          (upload) => {
            // Removed while it was uploading: nobody will send it.
            if (!latest.current.some((item) => item.id === draft.id)) {
              void api.discardUpload(upload.id).catch(() => {})
              return
            }
            setFiles((list) =>
              list.map((item) => (item.id === draft.id ? { ...item, state: 'done', upload, size: upload.size } : item)),
            )
          },
          (reason: unknown) =>
            setFiles((list) =>
              list.map((item) =>
                item.id === draft.id
                  ? { ...item, state: 'error', error: errorMessage(reason, 'Could not upload this file.') }
                  : item,
              ),
            ),
        )
      }
    },
    [onError, setFiles],
  )

  const remove = useCallback(
    (id: string) => {
      const gone = latest.current.find((item) => item.id === id)
      if (gone?.upload) void api.discardUpload(gone.upload.id).catch(() => {})
      setFiles((current) => current.filter((item) => item.id !== id))
    },
    [setFiles],
  )

  /** Sent: the drafts leave the box, their uploads now belong to the message. */
  const clear = useCallback(() => setFiles(() => []), [setFiles])

  /** Puts drafts back after a failed send, or files a queued message handed back, after what is there. */
  const restore = useCallback(
    (drafts: FileDraft[]) => {
      if (drafts.length === 0) return
      setFiles((current) => {
        const known = new Set(current.map((item) => item.upload?.id).filter(Boolean))
        return [...current, ...drafts.filter((item) => !item.upload || !known.has(item.upload.id))]
      })
    },
    [setFiles],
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
