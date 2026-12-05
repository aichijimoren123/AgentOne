import type { Database } from 'bun:sqlite'
import { formatOneTimeCode, generateOneTimeCode, normalizeOneTimeCode } from '../auth/account-store.ts'
import { createId, hashesEqual, sha256 } from '../db/ids.ts'

export const BIND_CODE_TTL_MS = 10 * 60 * 1000

/** A machine that joined the hub and runs chats. Its token lives on the terminal; the hub keeps the hash. */
export type TerminalRecord = {
  id: string
  userId: string | null
  label: string
  platform: string
  version: string
  createdAt: number
  lastSeenAt: number | null
}

type TerminalRow = {
  id: string
  user_id: string | null
  label: string
  token_hash: string
  platform: string
  version: string
  created_at: number
  last_seen_at: number | null
}

type BindCodeRow = {
  id: string
  user_id: string
  code_hash: string
  label: string | null
  expires_at: number
  used_at: number | null
  created_at: number
}

function toRecord(row: TerminalRow): TerminalRecord {
  return {
    id: row.id,
    userId: row.user_id,
    label: row.label,
    platform: row.platform,
    version: row.version,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  }
}

export function listTerminals(db: Database, userId?: string): TerminalRecord[] {
  const rows =
    userId !== undefined
      ? db.query<TerminalRow, [string]>('SELECT * FROM terminals WHERE user_id = ? ORDER BY created_at').all(userId)
      : db.query<TerminalRow, []>('SELECT * FROM terminals ORDER BY created_at').all()
  return rows.map(toRecord)
}

export function getTerminal(db: Database, id: string, userId?: string) {
  const row =
    userId !== undefined
      ? db.query<TerminalRow, [string, string]>('SELECT * FROM terminals WHERE id = ? AND user_id = ?').get(id, userId)
      : db.query<TerminalRow, [string]>('SELECT * FROM terminals WHERE id = ?').get(id)
  return row ? toRecord(row) : null
}

export function findTerminalByToken(db: Database, token: string) {
  const tokenHash = sha256(token)
  const row = db.query<TerminalRow, [string]>('SELECT * FROM terminals WHERE token_hash = ?').get(tokenHash)
  if (!row || !hashesEqual(tokenHash, row.token_hash)) return null
  return toRecord(row)
}

export function createTerminal(
  db: Database,
  input: { userId: string | null; label: string; platform: string; version: string; token: string },
) {
  const id = createId('term')
  const now = Date.now()
  db.query(
    'INSERT INTO terminals (id, user_id, label, token_hash, platform, version, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(id, input.userId, input.label, sha256(input.token), input.platform, input.version, now)
  return getTerminal(db, id)!
}

export function assignUnownedTerminals(db: Database, userId: string) {
  return db.query('UPDATE terminals SET user_id = ? WHERE user_id IS NULL').run(userId).changes
}

export function renameTerminal(db: Database, id: string, label: string, userId?: string) {
  const result =
    userId !== undefined
      ? db.query('UPDATE terminals SET label = ? WHERE id = ? AND user_id = ?').run(label, id, userId)
      : db.query('UPDATE terminals SET label = ? WHERE id = ?').run(label, id)
  if (result.changes === 0) return null
  return getTerminal(db, id, userId)
}

export function touchTerminal(db: Database, id: string, info?: { platform: string; version: string }) {
  const now = Date.now()
  if (info) {
    db.query('UPDATE terminals SET last_seen_at = ?, platform = ?, version = ? WHERE id = ?').run(
      now,
      info.platform,
      info.version,
      id,
    )
  } else {
    db.query('UPDATE terminals SET last_seen_at = ? WHERE id = ?').run(now, id)
  }
}

export function deleteTerminal(db: Database, id: string, userId?: string) {
  const result =
    userId !== undefined
      ? db.query('DELETE FROM terminals WHERE id = ? AND user_id = ?').run(id, userId)
      : db.query('DELETE FROM terminals WHERE id = ?').run(id)
  return result.changes > 0
}

export function issueBindCode(
  db: Database,
  input: { userId: string; label?: string | null; ttlMs?: number; now?: number },
) {
  const now = input.now ?? Date.now()
  const ttlMs = input.ttlMs ?? BIND_CODE_TTL_MS
  const id = createId('bind')
  const raw = generateOneTimeCode(8)
  const code = formatOneTimeCode(raw)
  const expiresAt = now + ttlMs
  db.transaction(() => {
    db.query('DELETE FROM terminal_bind_codes WHERE expires_at <= ?').run(now)
    db.query(
      `INSERT INTO terminal_bind_codes (id, user_id, code_hash, label, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?)`,
    ).run(id, input.userId, sha256(raw), input.label ?? null, expiresAt, now)
  })()
  return { id, code, expiresAt }
}

export function consumeBindCodeAndCreateTerminal(
  db: Database,
  input: { code: string; label: string; platform: string; version: string; token: string; now?: number },
): { terminal: TerminalRecord; userId: string } | null {
  const normalized = normalizeOneTimeCode(input.code)
  if (!normalized) return null
  const candidateHash = sha256(normalized)
  const now = input.now ?? Date.now()

  return db
    .transaction(() => {
      const rows = db
        .query<BindCodeRow, [number]>('SELECT * FROM terminal_bind_codes WHERE used_at IS NULL AND expires_at > ?')
        .all(now)
      const matched = rows.find((row) => hashesEqual(candidateHash, row.code_hash))
      if (!matched) return null
      const consumed = db
        .query('UPDATE terminal_bind_codes SET used_at = ? WHERE id = ? AND used_at IS NULL AND expires_at > ?')
        .run(now, matched.id, now)
      if (consumed.changes !== 1) return null
      const terminal = createTerminal(db, {
        userId: matched.user_id,
        label: matched.label || input.label || 'Terminal',
        platform: input.platform,
        version: input.version,
        token: input.token,
      })
      return { terminal, userId: matched.user_id }
    })
    .immediate()
}

export function clearPendingBindCodes(db: Database) {
  db.query('DELETE FROM terminal_bind_codes WHERE used_at IS NULL').run()
}
