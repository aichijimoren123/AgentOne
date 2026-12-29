import type { ImageDraft } from '@/types'
import { MAX_FILE_BYTES } from './attachments'
import { localId } from './id'

/** Longest side sent to a host that takes images only inside the message. */
const MAX_SIDE = 1600
/** What such a host accepts. Only a GIF, sent as it is, gets near it. */
const MAX_INLINE_BYTES = 8 * 1024 * 1024
/** WebP keeps the edges of small text at this quality; screenshots come out a fraction of their PNG size. */
const WEBP_QUALITY = 0.9
const JPEG_QUALITY = 0.85

/** A draft that shows at once, on its way as it was picked. One over the upload limit fails here. */
export function startImage(file: File): ImageDraft {
  const error = file.size > MAX_FILE_BYTES ? 'Each image must be under 50 MB.' : null
  return {
    id: localId('img'),
    name: file.name || 'image',
    preview: URL.createObjectURL(file),
    state: error ? 'error' : 'uploading',
    progress: 0,
    mimeType: file.type,
    data: '',
    // Kept only when it can go: a draft that failed with its bytes offers another try.
    blob: error ? null : file,
    size: file.size,
    error,
  }
}

/**
 * For a host from before images were uploaded: the whole message has to fit in one request there. Big photos are
 * scaled to `MAX_SIDE` and re-encoded as JPEG, big PNGs as WebP, which keeps transparency and crisp text (a browser
 * that cannot write WebP gives a PNG instead); GIFs, and images already small, stay as they are.
 */
export async function shrinkImage(file: Blob): Promise<Blob> {
  const shrunk = await shrink(file)
  if (shrunk.size > MAX_INLINE_BYTES) throw new Error('Each image must be under 8 MB')
  return shrunk
}

async function shrink(file: Blob): Promise<Blob> {
  try {
    if (file.type === 'image/gif') return file

    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size < 2 * 1024 * 1024) {
      bitmap.close()
      return file
    }

    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const [mimeType, quality] =
      file.type === 'image/png' ? (['image/webp', WEBP_QUALITY] as const) : (['image/jpeg', JPEG_QUALITY] as const)
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mimeType, quality))
    if (!blob) throw new Error('Could not read this image')
    return blob
  } catch {
    throw new Error('Could not read this image')
  }
}

export function toBase64(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '')
    reader.onerror = () => reject(new Error('Could not read this image'))
    reader.readAsDataURL(blob)
  })
}

/** "PNG · 820 KB" */
export function describeImage(mimeType: string, size: number) {
  const kind = mimeType.replace('image/', '').replace('jpeg', 'jpg').toUpperCase()
  return `${kind} · ${formatBytes(size)}`
}

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`
}
