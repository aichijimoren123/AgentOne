import type { ImageDraft } from '@/types'
import { localId } from './id'

/** Longest side sent to the model. Larger photos are scaled down in the browser first. */
const MAX_SIDE = 1600
const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']

/** A draft that shows immediately, before the file is read. */
export function startImage(file: File): ImageDraft {
  return {
    id: localId('img'),
    name: file.name || 'image',
    preview: URL.createObjectURL(file),
    state: 'processing',
    mimeType: file.type,
    data: '',
    size: file.size,
    error: null,
  }
}

/**
 * Reads the file behind a draft. Big photos are scaled to `MAX_SIDE` and re-encoded as JPEG (PNGs
 * stay PNG so screenshots keep crisp text); GIFs are sent as they are.
 */
export async function finishImage(draft: ImageDraft, file: File): Promise<ImageDraft> {
  if (!ACCEPTED.includes(file.type)) {
    return { ...draft, state: 'error', error: 'Only PNG, JPEG, WebP, or GIF' }
  }
  try {
    if (file.type === 'image/gif') return ready(draft, file.type, file)

    const bitmap = await createImageBitmap(file)
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    if (scale === 1 && file.size < 2 * 1024 * 1024) {
      bitmap.close()
      return ready(draft, file.type, file)
    }

    const canvas = document.createElement('canvas')
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const mimeType = file.type === 'image/png' ? 'image/png' : 'image/jpeg'
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mimeType, 0.85))
    if (!blob) throw new Error('Could not read this image')
    return ready(draft, mimeType, blob)
  } catch {
    return { ...draft, state: 'error', error: 'Could not read this image' }
  }
}

async function ready(draft: ImageDraft, mimeType: string, blob: Blob): Promise<ImageDraft> {
  return { ...draft, state: 'done', mimeType, data: await toBase64(blob), size: blob.size, error: null }
}

function toBase64(blob: Blob) {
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
