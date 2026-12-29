import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { resizeImage } from '@earendil-works/pi-coding-agent'
import { isImageType } from './attachments.ts'
import type { UploadStore } from './uploads.ts'

/** The largest picture a model takes, when it says (`inputLimits.images.resize`). pi's defaults fill in the rest. */
export type ImageLimits = { maxWidth?: number; maxHeight?: number; maxBytes?: number }

/** An uploaded image as the model is shown it, with the size it has there and the size it really is. */
export type ShownImage = NonNullable<Awaited<ReturnType<typeof resizeImage>>>

/**
 * pi scales any image over its limits (2000px, 4.5 MB of base64) before a model sees it, and takes a JPEG at
 * quality 80 when that is smaller, which blurs small text. Images are scaled here first, to the same limits at this
 * quality, and pi then passes them on untouched.
 */
const MODEL_QUALITY = 95
/** Tiles are at most 160px, shown on dense screens and cropped to a square. */
const SMALL = { maxWidth: 800, maxHeight: 800 }
/** Below this an image is its own small version. */
const SMALL_ENOUGH = 200 * 1024
/** Images made ready before a message sends them. The oldest go first; one that is gone is made again. */
const MAX_READY = 12

/**
 * Uploads are kept exactly as they were picked. This makes the smaller versions of the images among them: what the
 * model is shown, and what the transcript draws in its tiles.
 */
export function createUploadedImages(uploads: UploadStore) {
  const ready = new Map<string, Promise<ShownImage | null>>()
  let last: Promise<unknown> = Promise.resolve()

  /** One at a time: a big photo takes hundreds of megabytes while it is decoded. */
  function resize(id: string, options: Parameters<typeof resizeImage>[2]) {
    const run = last.then(async () => {
      const upload = uploads.file(id)
      if (!upload || upload.handle.size === 0) return null
      return resizeImage(await upload.handle.bytes(), upload.mimeType, options)
    })
    last = run.catch(() => {})
    return run
  }

  /** What the model is shown of an uploaded image. Null when it cannot be read as a picture. */
  function forModel(id: string, limits: ImageLimits = {}) {
    const key = `${id} ${JSON.stringify(limits)}`
    const known = ready.get(key)
    if (known) return known
    const made = resize(id, { ...limits, jpegQuality: MODEL_QUALITY }).catch((error) => {
      console.error('could not prepare an image for the model', error)
      return null
    })
    ready.set(key, made)
    for (const oldest of ready.keys()) {
      if (ready.size <= MAX_READY) break
      ready.delete(oldest)
    }
    return made
  }

  /** Starts on an image as soon as it is uploaded, so the message that sends it does not wait. */
  function prepare(id: string) {
    if (isImageType(uploads.get(id)?.mimeType ?? '')) void forModel(id)
  }

  /** A small version for a tile, kept beside the original. Null when the original should be served. */
  async function small(id: string) {
    const upload = uploads.get(id)
    const source = uploads.source(id)
    // A GIF keeps moving.
    if (!upload || !source || !isImageType(upload.mimeType) || upload.mimeType === 'image/gif') return null
    if (upload.size <= SMALL_ENOUGH) return null
    // No upload can be called this: names never start with a dot.
    const kept = (ext: string) => join(dirname(source), `.small.${ext}`)
    if (existsSync(kept('jpg'))) return { handle: Bun.file(kept('jpg')), mimeType: 'image/jpeg' }
    if (existsSync(kept('png'))) return { handle: Bun.file(kept('png')), mimeType: 'image/png' }
    const made = await resize(id, SMALL).catch(() => null)
    if (!made?.wasResized || !existsSync(source)) return null
    const file = kept(made.mimeType === 'image/png' ? 'png' : 'jpg')
    await Bun.write(file, Buffer.from(made.data, 'base64'))
    return { handle: Bun.file(file), mimeType: made.mimeType }
  }

  return { forModel, prepare, small }
}
