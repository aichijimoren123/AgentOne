import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createId } from '../db/ids.ts'
import { HttpError } from '../http/errors.ts'
import type { TurnImage } from '../runtimes/runtime.ts'
import type { AttachmentDTO } from '../types.ts'

const TYPES: Record<string, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
  'image/gif': 'gif',
}
export const MAX_IMAGES = 6
/** Decoded size. The browser shrinks photos before sending, so real ones stay well under this. */
const MAX_BYTES = 8 * 1024 * 1024

/** An image type the composer attaches and the model can be shown. */
export function isImageType(mimeType: string) {
  return Object.hasOwn(TYPES, mimeType)
}

/**
 * Images attached to user messages, kept as files under `<data>/attachments`. A browser uploads its images
 * first now (`uploads.ts`); this store takes the ones an older one still sends inside the message, and those
 * read from pi's own files.
 */
export function createAttachmentStore(dataDir: string) {
  const dir = join(dataDir, 'attachments')
  mkdirSync(dir, { recursive: true })
  const pathOf = (id: string, mimeType: string) => join(dir, `${id}.${TYPES[mimeType] ?? 'bin'}`)

  /** Checks the request's `images` field; throws an HttpError the user can act on. */
  function parse(value: unknown): TurnImage[] {
    if (value === undefined || value === null) return []
    if (!Array.isArray(value)) throw new HttpError(400, 'Images must be a list.')
    if (value.length > MAX_IMAGES) throw new HttpError(400, `Attach at most ${MAX_IMAGES} images.`)
    return value.map((item) => {
      const image = item as { mimeType?: unknown; data?: unknown; name?: unknown } | null
      const mimeType = typeof image?.mimeType === 'string' ? image.mimeType : ''
      const data = typeof image?.data === 'string' ? image.data : ''
      // Shown in the transcript only; strip path parts and control characters.
      const name =
        typeof image?.name === 'string'
          ? image.name
              .split(/[\\/]/)
              .at(-1)
              ?.replace(/[\u0000-\u001f]/g, '')
              .slice(0, 120) || null
          : null
      if (!TYPES[mimeType]) throw new HttpError(400, 'Attach PNG, JPEG, WebP, or GIF images.')
      if (!data || !/^[A-Za-z0-9+/]+=*$/.test(data)) throw new HttpError(400, 'An image did not arrive intact.')
      if ((data.length * 3) / 4 > MAX_BYTES) throw new HttpError(400, 'Each image must be under 8 MB.')
      return { mimeType, data, name }
    })
  }

  async function save(images: TurnImage[]): Promise<AttachmentDTO[]> {
    const saved: AttachmentDTO[] = []
    for (const image of images) {
      const id = createId('att')
      const bytes = Buffer.from(image.data, 'base64')
      await Bun.write(pathOf(id, image.mimeType), bytes)
      saved.push({ id, mimeType: image.mimeType, name: image.name ?? null, size: bytes.length })
    }
    return saved
  }

  /** Idempotently writes a deterministic attachment extracted from a Pi JSONL session file. */
  function saveDeterministic(id: string, mimeType: string, data: string): AttachmentDTO | null {
    if (!TYPES[mimeType] || !data) return null
    const target = pathOf(id, mimeType)
    const existing = Bun.file(target)
    if (existing.size > 0) {
      return { id, mimeType, name: null, size: existing.size }
    }
    const bytes = Buffer.from(data, 'base64')
    if (bytes.length === 0 || bytes.length > MAX_BYTES) return null
    writeFileSync(target, bytes)
    return { id, mimeType, name: null, size: bytes.length }
  }

  function remove(attachments: AttachmentDTO[]) {
    // Files (with a `path`) are uploads: they outlive the message for the file library (file-attachments.md §8).
    for (const item of attachments) if (!item.path) rmSync(pathOf(item.id, item.mimeType), { force: true })
  }

  /** The file for an attachment id, or null. Ids are generated here, so anything else is rejected. */
  function file(id: string) {
    if (!/^att_[A-Za-z0-9_-]+$/.test(id)) return null
    for (const [mimeType, ext] of Object.entries(TYPES)) {
      const handle = Bun.file(join(dir, `${id}.${ext}`))
      if (handle.size > 0) return { handle, mimeType }
    }
    return null
  }

  return { parse, save, saveDeterministic, remove, file }
}

export type AttachmentStore = ReturnType<typeof createAttachmentStore>
