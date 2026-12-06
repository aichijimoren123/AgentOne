import { isAbsolute, relative, resolve, sep } from 'node:path'
import type { Database } from 'bun:sqlite'
import { expandHome } from '../projects/folders.ts'

/**
 * Files one chat turn wrote, stored on the terminal so the transcript card can list names without git.
 * A turn starts at a user message. Paths inside the workspace are stored relative to it; anything else
 * is kept as the tool wrote it. Diffs stay a Changes-panel read.
 */

export type TurnRollupFile = { path: string }

export type TurnRollup = {
  id: string
  prompt: string
  createdAt: number
  files: TurnRollupFile[]
}

const WRITING_TOOLS = new Set(['edit', 'write'])

type RollupRow = {
  id: string
  role: 'user' | 'assistant' | 'tool'
  content: string
  tool_name: string | null
  tool_status: string | null
  created_at: number
  path: string | null
}

type StoredRow = {
  turn_id: string
  prompt: string
  created_at: number
  paths: string
}

export function turnRollupMissing(db: Database, sessionId: string): boolean {
  const row = db
    .query<{ turn_rollup_at: number | null }, [string]>('SELECT turn_rollup_at FROM sessions WHERE id = ?')
    .get(sessionId)
  return !row || row.turn_rollup_at == null
}

/** Rebuilds the rollup from message rows. `json_extract` keeps the path and leaves the rest of `tool_input` in SQLite. */
export function recordTurnRollup(db: Database, sessionId: string, workspacePath: string): TurnRollup[] {
  const rows = db
    .query<RollupRow, [string]>(
      `SELECT id, role,
              CASE WHEN role = 'user' THEN substr(content, 1, 200) ELSE '' END AS content,
              tool_name, tool_status, created_at,
              CASE WHEN role = 'tool' THEN json_extract(tool_input, '$.path') ELSE NULL END AS path
       FROM messages
       WHERE session_id = ?
         AND (role = 'user' OR (role = 'tool' AND tool_name IN ('edit', 'write') AND tool_status = 'done'))
       ORDER BY display_order ASC, item_order ASC, rowid ASC`,
    )
    .all(sessionId)

  const cwd = expandHome(workspacePath)
  const turns: TurnRollup[] = []
  let current: TurnRollup | null = null
  for (const row of rows) {
    if (row.role === 'user') {
      current = { id: row.id, prompt: turnPrompt(row.content), createdAt: row.created_at, files: [] }
      turns.push(current)
      continue
    }
    if (!current || row.role !== 'tool' || !row.tool_name || !WRITING_TOOLS.has(row.tool_name)) continue
    if (row.tool_status !== 'done') continue
    if (typeof row.path !== 'string' || !row.path.trim()) continue
    const path = cardPath(cwd, row.path)
    if (!path || current.files.some((file) => file.path === path)) continue
    current.files.push({ path })
  }
  const written = turns.filter((turn) => turn.files.length > 0)

  db.transaction(() => {
    db.query('DELETE FROM turn_changes WHERE session_id = ?').run(sessionId)
    const insert = db.query(
      'INSERT INTO turn_changes (session_id, turn_id, prompt, created_at, paths) VALUES (?, ?, ?, ?, ?)',
    )
    for (const turn of written) {
      insert.run(sessionId, turn.id, turn.prompt, turn.createdAt, JSON.stringify(turn.files.map((file) => file.path)))
    }
    db.query('UPDATE sessions SET turn_rollup_at = ? WHERE id = ?').run(Date.now(), sessionId)
  })()
  return written
}

/** The stored rollup. The first read of an older chat builds it from messages and does not run git. */
export function listTurnRollup(db: Database, sessionId: string, workspacePath: string): TurnRollup[] {
  if (turnRollupMissing(db, sessionId)) return recordTurnRollup(db, sessionId, workspacePath)
  return db
    .query<StoredRow, [string]>(
      'SELECT turn_id, prompt, created_at, paths FROM turn_changes WHERE session_id = ? ORDER BY created_at ASC, turn_id ASC',
    )
    .all(sessionId)
    .map((row) => ({
      id: row.turn_id,
      prompt: row.prompt,
      createdAt: row.created_at,
      files: parsePaths(row.paths).map((path) => ({ path })),
    }))
}

function turnPrompt(content: string) {
  const text = content.replace(/\s+/g, ' ').trim()
  return text.length > 60 ? `${text.slice(0, 59)}…` : text || 'Untitled turn'
}

/** Workspace-relative when the tool path sits in the project folder. No git. */
function cardPath(cwd: string, toolPath: string): string | null {
  const trimmed = toolPath.trim()
  if (!trimmed) return null
  const absolute = resolve(cwd, expandHome(trimmed))
  const rel = relative(cwd, absolute)
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return trimmed
  return rel.split(sep).join('/')
}

function parsePaths(raw: string): string[] {
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter((item): item is string => typeof item === 'string' && item.length > 0)
  } catch {
    return []
  }
}
