import { Database } from 'bun:sqlite'
import { chmodSync, cpSync, existsSync, mkdirSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { deskEnv } from '../desk-env.ts'

/**
 * Where a desk keeps its SQLite, attachments and hub link: `~/.agentone`, the same folder whichever
 * checkout or role (standalone, hub, terminal) starts it. `AGENT_DESK_DATA` still overrides it.
 *
 * Older versions kept everything in `<repo>/data`. The first start that finds no database in the
 * new folder copies the old one over (SQLite via `VACUUM INTO`, so the WAL is included and the copy
 * is consistent). The old folder is left as it was, as a backup.
 */

export const DB_FILE = 'agent-desk.sqlite'
export const HUB_DB_FILE = 'agent-desk-hub.sqlite'
/** Written into the old folder once it has been copied, so it is not copied or warned about again. */
export const MOVED_MARKER = 'MOVED-TO-AGENTONE.txt'
const COPIED_DIRS = ['attachments', 'pi-sessions']
const COPIED_FILES = ['link.json']

export function defaultDataDir(env: Record<string, string | undefined> = deskEnv(), home = homedir()) {
  const override = env.AGENT_DESK_DATA?.trim()
  if (override) return resolve(override.replace(/^~(?=$|\/)/, home))
  return join(home, '.agentone')
}

export type LegacyDataResult =
  | { kind: 'none' }
  | { kind: 'migrated'; from: string; files: string[] }
  /** Both folders hold a database; nothing was touched. */
  | { kind: 'conflict'; from: string }

export function migrateLegacyData(legacyDir: string, dataDir: string): LegacyDataResult {
  const from = resolve(legacyDir)
  const to = resolve(dataDir)
  mkdirSync(to, { recursive: true })
  // Device hashes, the hub link token and chats live here.
  chmodSync(to, 0o700)
  if (from === to) return { kind: 'none' }

  const legacyDbs = [DB_FILE, HUB_DB_FILE].filter((name) => existsSync(join(from, name)))
  if (legacyDbs.length === 0 || existsSync(join(from, MOVED_MARKER))) return { kind: 'none' }
  if (legacyDbs.some((name) => existsSync(join(to, name)))) return { kind: 'conflict', from }

  const files: string[] = []
  for (const name of legacyDbs) {
    copySqlite(join(from, name), join(to, name))
    files.push(name)
  }
  if (legacyDbs.includes(DB_FILE)) rewriteSessionPaths(join(to, DB_FILE), from, to)

  for (const name of COPIED_DIRS) {
    if (!existsSync(join(from, name))) continue
    cpSync(join(from, name), join(to, name), { recursive: true, force: false, errorOnExist: false })
    files.push(`${name}/`)
  }
  for (const name of COPIED_FILES) {
    if (!existsSync(join(from, name)) || existsSync(join(to, name))) continue
    cpSync(join(from, name), join(to, name))
    chmodSync(join(to, name), 0o600)
    files.push(name)
  }

  writeFileSync(
    join(from, MOVED_MARKER),
    `Copied to ${to} on ${new Date().toISOString()}.\nThe desk no longer reads this folder; it is kept as a backup.\n`,
  )
  return { kind: 'migrated', from, files }
}

function copySqlite(source: string, target: string) {
  const db = new Database(source)
  try {
    // A consistent snapshot that includes committed WAL pages and keeps `user_version`.
    db.query('VACUUM INTO ?').run(target)
  } finally {
    db.close()
  }
}

/** Chats started by older versions point at Pi files under the old folder. */
function rewriteSessionPaths(dbFile: string, from: string, to: string) {
  const db = new Database(dbFile)
  try {
    const table = db.query(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'sessions'`).get()
    if (!table) return
    const prefix = `${from}/`
    db.query(
      `UPDATE sessions SET pi_session_file = ? || substr(pi_session_file, ?)
        WHERE substr(pi_session_file, 1, ?) = ?`,
    ).run(`${to}/`, prefix.length + 1, prefix.length, prefix)
  } finally {
    db.close()
  }
}
