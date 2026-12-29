/**
 * The note appended to a user message that carries files (docs/plan/file-attachments.md §4).
 *
 * pi gets the message text plus this footer, and keeps both in its session file; Desk shows the text alone and
 * draws the files as cards. `splitFooter` is how the two are told apart again when a pi transcript is read back.
 */

/** Where a chat's files are copied, relative to its working folder. Git-excluded on first write. */
export const ATTACHMENTS_DIR = '.agentone/attachments'

/**
 * A file named in the footer. `path` is relative to the chat's working folder. `shown` marks the original of an
 * image that is also in the message itself, so it is not drawn a second time as a file.
 */
export type FooterFile = { id: string; name: string; path: string; size: number; mimeType: string; shown?: boolean }

/** How the model sees an image, when that is smaller than the original: `2000x1389 of 2880x2000`. */
export type ShownSize = { width: number; height: number; originalWidth: number; originalHeight: number }
/** A file to name in the footer. `shown` is set for the original of an image in the message. */
export type FooterEntry = Omit<FooterFile, 'path' | 'shown'> & { shown?: ShownSize }

const OPEN = '<attachments>'
const CLOSE = '</attachments>'
const ID = 'att_[A-Za-z0-9_-]+'
const MIME = /^[A-Za-z0-9][\w.+-]*\/[A-Za-z0-9][\w.+-]*$/
const LINE = new RegExp(
  `^- (\\.agentone/attachments/(${ID})/([^/\\n]+)) \\((\\d+(?:\\.\\d)?) (B|KB|MB|GB), ([^,()\\s]+)(, shown in this message(?: at \\d+x\\d+ of \\d+x\\d+)?)?\\)$`,
)
const UNITS = { B: 1, KB: 1024, MB: 1024 ** 2, GB: 1024 ** 3 } as const

/**
 * One safe path segment from an untrusted file name: last path part only, no control characters or separators,
 * no leading dots (never `.`, `..` or a hidden file), at most 200 characters, `file` when nothing is left.
 */
export function sanitizeAttachmentName(raw: string): string {
  const base = raw.replace(/\\/g, '/').split('/').at(-1) ?? ''
  const cleaned = Array.from(base)
    .map((char) => {
      const code = char.codePointAt(0) ?? 0
      return code < 0x20 || code === 0x7f || char === ':' ? '_' : char
    })
    .join('')
    .trim()
    .replace(/^[.\s]+/, '')
  return Array.from(cleaned).slice(0, 200).join('').trim() || 'file'
}

/** A MIME type safe to print in the footer; anything odd becomes `application/octet-stream`. */
export function normalizeMimeType(raw: string | null | undefined): string {
  const value = (raw ?? '').split(';')[0]!.trim().toLowerCase()
  return MIME.test(value) ? value : 'application/octet-stream'
}

/** `512 B`, `36 KB`, `1.2 MB`: one decimal below 10 of a unit, whole numbers above. */
export function formatAttachmentSize(bytes: number): string {
  const size = Math.max(0, Math.round(bytes))
  if (size < 1024) return `${size} B`
  for (const unit of ['KB', 'MB', 'GB'] as const) {
    const value = size / UNITS[unit]
    const shown = value < 10 ? Math.round(value * 10) / 10 : Math.round(value)
    if (shown < 1024 || unit === 'GB') return `${shown} ${unit}`
  }
  return `${size} B`
}

/** The workspace-relative path a file is copied to. `name` must already be sanitized. */
export function attachmentPath(id: string, name: string): string {
  return `${ATTACHMENTS_DIR}/${id}/${name}`
}

/**
 * The text pi gets: the user's words, a blank line, then one line per file. No files, no footer. The line of an
 * image in the message says at what size it is shown there: for more detail the agent can crop the original.
 */
export function formatFooter(text: string, files: FooterEntry[]): string {
  const body = text.trimEnd()
  if (files.length === 0) return body
  const lines = files.map((file) => {
    const path = attachmentPath(file.id, sanitizeAttachmentName(file.name))
    return `- ${path} (${formatAttachmentSize(file.size)}, ${normalizeMimeType(file.mimeType)}${shownNote(file.shown)})`
  })
  const footer = [OPEN, ...lines, CLOSE].join('\n')
  return body ? `${body}\n\n${footer}` : footer
}

function shownNote(shown: ShownSize | undefined) {
  if (!shown) return ''
  const { width, height, originalWidth, originalHeight } = shown
  const scaled = width !== originalWidth || height !== originalHeight
  return `, shown in this message${scaled ? ` at ${width}x${height} of ${originalWidth}x${originalHeight}` : ''}`
}

/**
 * Takes a footer off the end of a message. Only a whole block at the very end counts, and every line in it must
 * be well formed; otherwise the text is returned untouched, so a user who types `<attachments>` keeps it.
 */
export function splitFooter(text: string): { text: string; files: FooterFile[] } {
  const untouched = { text, files: [] }
  const trimmed = text.trimEnd()
  if (!trimmed.endsWith(`\n${CLOSE}`)) return untouched
  const start = trimmed.lastIndexOf(OPEN)
  if (start < 0 || (start > 0 && !trimmed.slice(0, start).endsWith('\n'))) return untouched
  const parts = trimmed.slice(start + OPEN.length, trimmed.length - CLOSE.length).split('\n')
  if (parts.length < 3 || parts[0] !== '' || parts.at(-1) !== '') return untouched
  const lines = parts.slice(1, -1)
  const files: FooterFile[] = []
  for (const line of lines) {
    const match = LINE.exec(line)
    if (!match) return untouched
    const [, path, id, name, amount, unit, mimeType, shown] = match
    files.push({
      id: id!,
      name: name!,
      path: path!,
      size: Math.round(Number(amount) * UNITS[unit as keyof typeof UNITS]),
      mimeType: mimeType!,
      ...(shown ? { shown: true } : {}),
    })
  }
  return { text: trimmed.slice(0, start).trimEnd(), files }
}
