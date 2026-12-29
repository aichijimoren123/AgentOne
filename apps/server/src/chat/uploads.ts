import { createHash } from 'node:crypto'
import { mkdirSync, readdirSync, rmSync, statSync } from 'node:fs'
import { join } from 'node:path'
import type { Database } from 'bun:sqlite'
import { HttpError } from '../agent/agent.ts'
import { createId } from '../db/ids.ts'
import { normalizeMimeType, sanitizeAttachmentName } from './attachment-footer.ts'

/** A file the user uploaded for a message (docs/plan/file-attachments.md §3). */
export type UploadDTO = { id: string; name: string; size: number; mimeType: string }

/** Decoded size limit for one file. The hub forwards at most 64 MB, so one file at a time stays under it. */
export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024
/** An upload never sent in a message is removed this long after it arrived. */
export const UPLOAD_DRAFT_TTL_MS = 24 * 60 * 60 * 1000
const ID = /^att_[A-Za-z0-9_-]+$/

type UploadRow = {
  id: string
  name: string
  mime_type: string
  size: number
  sha256: string
  created_at: number
  sent_at: number | null
}

/**
 * Uploads live in `<data>/attachments/<id>/<name>`, beside the older `<id>.<ext>` images, and in the `uploads`
 * table. An upload belongs to no chat until a message sends it (`upload_refs`); sent ones are kept when the
 * chat goes, for the file library to come (§8 Q2). Only drafts, never sent, are pruned.
 */
export function createUploadStore(db: Database, dataDir: string, now: () => number = Date.now) {
  const dir = join(dataDir, 'attachments')
  mkdirSync(dir, { recursive: true })

  const toDTO = (row: UploadRow): UploadDTO => ({
    id: row.id,
    name: row.name,
    size: row.size,
    mimeType: row.mime_type,
  })
  const row = (id: string) =>
    ID.test(id) ? db.query<UploadRow, [string]>('SELECT * FROM uploads WHERE id = ?').get(id) : null

  /**
   * Streams one file to disk, hashing as it goes. `declaredSize` (Content-Length) lets an oversized file be
   * refused before a byte is written; the running count catches one that lied about it.
   */
  async function save(input: {
    name: string
    mimeType: string | null | undefined
    body: ReadableStream<Uint8Array> | null
    declaredSize?: number | null
  }): Promise<UploadDTO> {
    if (input.declaredSize != null && input.declaredSize > MAX_UPLOAD_BYTES) throw tooLarge()
    if (!input.body) throw new HttpError(400, 'The file is empty.')
    const id = createId('att')
    const name = sanitizeAttachmentName(input.name)
    const folder = join(dir, id)
    mkdirSync(folder, { recursive: true })
    const writer = Bun.file(join(folder, name)).writer()
    const hash = createHash('sha256')
    let size = 0
    try {
      for await (const chunk of input.body) {
        size += chunk.byteLength
        if (size > MAX_UPLOAD_BYTES) throw tooLarge()
        hash.update(chunk)
        writer.write(chunk)
      }
      await writer.end()
      if (size === 0) throw new HttpError(400, 'The file is empty.')
    } catch (error) {
      await Promise.resolve(writer.end()).catch(() => {})
      rmSync(folder, { recursive: true, force: true })
      throw error
    }
    const upload: UploadRow = {
      id,
      name,
      mime_type: normalizeMimeType(input.mimeType),
      size,
      sha256: hash.digest('hex'),
      created_at: now(),
      sent_at: null,
    }
    db.query(
      'INSERT INTO uploads (id, name, mime_type, size, sha256, created_at, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    ).run(upload.id, upload.name, upload.mime_type, upload.size, upload.sha256, upload.created_at, null)
    return toDTO(upload)
  }

  function get(id: string): UploadDTO | null {
    const found = row(id)
    return found ? toDTO(found) : null
  }

  /** The bytes of an upload, for `/api/attachments/:id`. */
  function file(id: string) {
    const found = row(id)
    if (!found) return null
    const handle = Bun.file(join(dir, found.id, found.name))
    return { handle, mimeType: found.mime_type, name: found.name }
  }

  /** Where an upload's bytes are on disk, to copy into a chat's folder. */
  function source(id: string): string | null {
    const found = row(id)
    return found ? join(dir, found.id, found.name) : null
  }

  /** Removes an upload no message has sent. A sent one stays: 409. Unknown: 404. */
  function discard(id: string) {
    const found = row(id)
    if (!found) throw new HttpError(404, 'Upload not found.')
    if (found.sent_at !== null) throw new HttpError(409, 'That file was already sent.')
    remove(found.id)
  }

  function remove(id: string) {
    db.query('DELETE FROM uploads WHERE id = ?').run(id)
    rmSync(join(dir, id), { recursive: true, force: true })
  }

  /** Drafts older than the TTL go, and so do folders the table no longer knows (a crash mid-upload). */
  function prune() {
    const cutoff = now() - UPLOAD_DRAFT_TTL_MS
    const stale = db
      .query<{ id: string }, [number]>('SELECT id FROM uploads WHERE sent_at IS NULL AND created_at < ?')
      .all(cutoff)
    for (const { id } of stale) remove(id)
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || !ID.test(entry.name) || row(entry.name)) continue
      const folder = join(dir, entry.name)
      const age = now() - statSync(folder).mtimeMs
      if (age > UPLOAD_DRAFT_TTL_MS) rmSync(folder, { recursive: true, force: true })
    }
    return stale.length
  }

  /** A message sent these uploads. They stop being drafts. */
  function addRefs(sessionId: string, messageId: string, ids: string[]) {
    const at = now()
    db.transaction(() => {
      for (const id of ids) {
        db.query(
          'INSERT OR IGNORE INTO upload_refs (upload_id, session_id, message_id, created_at) VALUES (?, ?, ?, ?)',
        ).run(id, sessionId, messageId, at)
        db.query('UPDATE uploads SET sent_at = COALESCE(sent_at, ?) WHERE id = ?').run(at, id)
      }
    })()
  }

  /**
   * A queued message was taken back: its uploads go back to the composer as drafts, unless another message
   * still holds them. Returns them so the composer can show them again.
   */
  function dropMessageRefs(messageId: string): UploadDTO[] {
    const ids = db
      .query<{ upload_id: string }, [string]>('SELECT upload_id FROM upload_refs WHERE message_id = ?')
      .all(messageId)
      .map((r) => r.upload_id)
    db.transaction(() => {
      db.query('DELETE FROM upload_refs WHERE message_id = ?').run(messageId)
      for (const id of ids) {
        db.query(
          `UPDATE uploads SET sent_at = NULL, created_at = ?
           WHERE id = ? AND NOT EXISTS (SELECT 1 FROM upload_refs WHERE upload_id = ?)`,
        ).run(now(), id, id)
      }
    })()
    return ids.flatMap((id) => get(id) ?? [])
  }

  /**
   * Images go with the chat that showed them, as they always have: there is no file library to find them in.
   * One another message still holds stays. Call after the chat's refs are dropped.
   */
  function removeUnheld(ids: string[]) {
    for (const id of ids) {
      if (!row(id) || db.query('SELECT 1 FROM upload_refs WHERE upload_id = ?').get(id)) continue
      remove(id)
    }
  }

  /** A chat was deleted. Its uploads stay (they were sent), only the links to it go. */
  function dropSessionRefs(sessionId: string) {
    db.query('DELETE FROM upload_refs WHERE session_id = ?').run(sessionId)
  }

  return { save, get, file, source, discard, prune, addRefs, dropMessageRefs, dropSessionRefs, removeUnheld }
}

export type UploadStore = ReturnType<typeof createUploadStore>

function tooLarge() {
  return new HttpError(413, 'Each file must be under 50 MB.')
}
