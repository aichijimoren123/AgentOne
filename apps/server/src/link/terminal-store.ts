import type { Database } from 'bun:sqlite'
import { createId, sha256 } from '../db/ids.ts'

/** A machine that joined the hub and runs chats. Its token lives on the terminal; the hub keeps the hash. */
export type TerminalRecord = {
  id: string
  label: string
  platform: string
  version: string
  createdAt: number
  lastSeenAt: number | null
}

type TerminalRow = {
  id: string
  label: string
  token_hash: string
  platform: string
  version: string
  created_at: number
  last_seen_at: number | null
}

function toRecord(row: TerminalRow): TerminalRecord {
  return {
    id: row.id,
    label: row.label,
    platform: row.platform,
    version: row.version,
    createdAt: row.created_at,
    lastSeenAt: row.last_seen_at,
  }
}

export function listTerminals(db: Database): TerminalRecord[] {
  return db.query<TerminalRow, []>('SELECT * FROM terminals ORDER BY created_at').all().map(toRecord)
}

export function getTerminal(db: Database, id: string) {
  const row = db.query<TerminalRow, [string]>('SELECT * FROM terminals WHERE id = ?').get(id)
  return row ? toRecord(row) : null
}

export function findTerminalByToken(db: Database, token: string) {
  const row = db.query<TerminalRow, [string]>('SELECT * FROM terminals WHERE token_hash = ?').get(sha256(token))
  return row ? toRecord(row) : null
}

export function createTerminal(
  db: Database,
  input: { label: string; platform: string; version: string; token: string },
) {
  const id = createId('term')
  const now = Date.now()
  db.query(
    'INSERT INTO terminals (id, label, token_hash, platform, version, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(id, input.label, sha256(input.token), input.platform, input.version, now)
  return getTerminal(db, id)!
}

export function renameTerminal(db: Database, id: string, label: string) {
  db.query('UPDATE terminals SET label = ? WHERE id = ?').run(label, id)
  return getTerminal(db, id)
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

export function deleteTerminal(db: Database, id: string) {
  return db.query('DELETE FROM terminals WHERE id = ?').run(id).changes > 0
}
