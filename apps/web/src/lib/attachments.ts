import type { Attachment } from '@/types'

/** Pictures the composer sends to the model as images. Anything else goes as a file. */
export const COMPOSER_IMAGE_TYPES = ['image/png', 'image/jpeg', 'image/webp', 'image/gif']
/** docs/plan/file-attachments.md §8 Q1. The server says the same. */
export const MAX_FILES = 8
export const MAX_FILE_BYTES = 50 * 1024 * 1024

export function isComposerImage(file: { type: string }) {
  return COMPOSER_IMAGE_TYPES.includes(file.type)
}

/** A sent attachment that is a file the agent reads by path, not a picture shown in place. */
export function isFileAttachment(item: Attachment) {
  return Boolean(item.path) || !COMPOSER_IMAGE_TYPES.includes(item.mimeType)
}

/** `512 B`, `36 KB`, `1.2 MB`: the server's footer uses the same. */
export function formatFileSize(bytes: number) {
  const size = Math.max(0, Math.round(bytes))
  if (size < 1024) return `${size} B`
  for (const [unit, scale] of [
    ['KB', 1024],
    ['MB', 1024 ** 2],
    ['GB', 1024 ** 3],
  ] as const) {
    const value = size / scale
    const shown = value < 10 ? Math.round(value * 10) / 10 : Math.round(value)
    if (shown < 1024 || unit === 'GB') return `${shown} ${unit}`
  }
  return `${size} B`
}

/** A short type label for a file card: `PDF`, `DOCX`, `HTML`, or `FILE` when the name has no extension. */
export function fileKindLabel(name: string) {
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 ? name.slice(dot + 1) : ''
  return ext && ext.length <= 5 ? ext.toUpperCase() : 'FILE'
}
