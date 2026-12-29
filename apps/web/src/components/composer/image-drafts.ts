import { useCallback } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { localId } from '@/lib/id'
import { formatBytes, shrinkImage, startImage, toBase64 } from '@/lib/images'
import { sentImageBlob } from '@/lib/sent-images'
import { EMPTY_IMAGE_DRAFTS, useComposerDrafts } from '@/state/composer-draft-store'
import type { ImageDraft, Upload } from '@/types'

export const MAX_IMAGES = 6
/** Progress is drawn in steps of this, so an upload redraws the composer twenty times at most. */
const PROGRESS_STEP = 0.05

/** Uploads on their way, by draft id, so removing one stops it. */
const inFlight = new Map<string, AbortController>()

/**
 * Images waiting in a composer, scoped per session draft key like `useFileDrafts`. Each one is uploaded, as it
 * is, as soon as it is picked, all at the same time, so sending only names the upload ids.
 */
export function useImageDrafts(draftKey: string, onError: (key: string, message: string) => void) {
  const images = useComposerDrafts((state) => state.images[draftKey] ?? EMPTY_IMAGE_DRAFTS)

  const add = useCallback(
    (picked: File[], key: string = draftKey) => {
      const room = MAX_IMAGES - draftsOf(key).length
      if (picked.length > room) onError(key, `Attach at most ${MAX_IMAGES} images.`)
      const drafts = picked.slice(0, Math.max(0, room)).map(startImage)
      useComposerDrafts.getState().setImages(key, (current) => [...current, ...drafts])
      for (const draft of drafts) if (draft.blob) void upload(key, draft, draft.blob)
    },
    [draftKey, onError],
  )

  const remove = useCallback(
    (id: string, key: string = draftKey) => {
      const gone = draftsOf(key).find((item) => item.id === id)
      if (!gone) return
      inFlight.get(id)?.abort()
      if (gone.upload) void api.discardUpload(gone.upload.id).catch(() => {})
      URL.revokeObjectURL(gone.preview)
      useComposerDrafts.getState().setImages(key, (current) => current.filter((item) => item.id !== id))
    },
    [draftKey],
  )

  /** Uploads one that failed again. */
  const retry = useCallback(
    (id: string, key: string = draftKey) => {
      const draft = draftsOf(key).find((item) => item.id === id)
      if (draft?.blob && canRetryImage(draft)) void upload(key, draft, draft.blob)
    },
    [draftKey],
  )

  /** Puts back images a queued message handed back, after what is there. */
  const restore = useCallback(
    (drafts: ImageDraft[], key: string = draftKey) => {
      if (drafts.length === 0) return
      useComposerDrafts.getState().setImages(key, (current) => [...current, ...drafts])
    },
    [draftKey],
  )

  return { images, add, remove, retry, restore }
}

/** Failed on the way, not because of the image: trying again can work. */
export function canRetryImage(draft: ImageDraft) {
  return draft.state === 'error' && Boolean(draft.blob)
}

/** An image a queued message handed back, as a draft that is already uploaded. */
export function draftOfPicture(picture: Upload): ImageDraft {
  const blob = sentImageBlob(picture.id)
  return {
    id: localId('img'),
    name: picture.name,
    // A URL of its own: the draft revokes it, and the transcript may still be drawing the other one.
    preview: blob ? URL.createObjectURL(blob) : api.attachmentUrl(picture.id, 'small'),
    state: 'done',
    mimeType: picture.mimeType,
    data: '',
    blob,
    upload: picture,
    size: picture.size,
    error: null,
  }
}

function draftsOf(key: string) {
  return useComposerDrafts.getState().images[key] ?? EMPTY_IMAGE_DRAFTS
}

/** Changes one draft. False when it is gone: removed, or its chat deleted. */
function patch(key: string, id: string, change: Partial<ImageDraft>) {
  if (!draftsOf(key).some((item) => item.id === id)) return false
  useComposerDrafts
    .getState()
    .setImages(key, (current) => current.map((item) => (item.id === id ? { ...item, ...change } : item)))
  return true
}

async function upload(key: string, draft: ImageDraft, blob: Blob) {
  const { id, name } = draft
  const controller = new AbortController()
  inFlight.set(id, controller)
  patch(key, id, { state: 'uploading', progress: 0, error: null })
  const startedAt = performance.now()
  let shown = 0
  try {
    const { upload: sent, timing } = await api.uploadImage(blob, name, {
      signal: controller.signal,
      onProgress: (fraction) => {
        if (fraction < 1 && fraction - shown < PROGRESS_STEP) return
        shown = fraction
        patch(key, id, { progress: fraction })
      },
    })
    // Where the time goes, for comparing one line with another. The hub adds its two halves (`Server-Timing`).
    const took = Math.round(performance.now() - startedAt)
    console.debug(`[image upload] ${name}: ${formatBytes(blob.size)} in ${took} ms${timing ? ` (${timing})` : ''}`)
    if (!sent) {
      const small = await shrinkImage(blob)
      const data = await toBase64(small)
      patch(key, id, { state: 'done', upload: null, data, mimeType: small.type, size: small.size })
      return
    }
    // Its chat was deleted meanwhile: nobody will send it.
    if (!patch(key, id, { state: 'done', upload: sent })) void api.discardUpload(sent.id).catch(() => {})
  } catch (reason) {
    if (controller.signal.aborted) return
    patch(key, id, { state: 'error', error: errorMessage(reason, 'Could not upload this image.') })
  } finally {
    if (inFlight.get(id) === controller) inFlight.delete(id)
  }
}
