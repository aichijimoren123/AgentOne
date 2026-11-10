import { mkdirSync } from 'node:fs'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { join } from 'node:path'
import { Database } from 'bun:sqlite'
import type {
  DeviceDTO,
  MessageDTO,
  MessageRole,
  MessageStatus,
  ProjectDTO,
  SessionDTO,
  SessionStatus,
  ToolInput,
  ToolStatus,
} from './types.ts'

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

type ProjectRow = {
  id: string
  name: string
  slug: string
  workspace_path: string
  created_at: number
}

type SessionRow = {
  id: string
  project_id: string
  title: string
  status: SessionStatus
  engine: 'mock' | 'pi'
  interrupted: number
  pi_session_file: string | null
  pi_cursor: string | null
  created_at: number
  updated_at: number
  project_name: string
  project_slug: string
  workspace_path: string
}

type MessageRow = {
  id: string
  session_id: string
  role: MessageRole
  content: string
  tool_name: string | null
  tool_input: string | null
  tool_status: ToolStatus | null
  tool_phase: 'awaiting_approval' | 'executing' | null
  approval_id: string | null
  source_id: string | null
  tool_call_id: string | null
  status: MessageStatus
  created_at: number
}

type DeviceRow = {
  id: string
  label: string
  pairing_code_hash: string | null
  pairing_expires_at: number | null
  pairing_attempts: number
  token_hash: string | null
  created_at: number
  paired_at: number | null
  last_seen_at: number | null
}

const SESSION_SELECT = `
  SELECT
    s.id,
    s.project_id,
    s.title,
    s.status,
    s.engine,
    s.interrupted,
    s.pi_session_file,
    s.pi_cursor,
    s.created_at,
    s.updated_at,
    p.name AS project_name,
    p.slug AS project_slug,
    p.workspace_path
  FROM sessions s
  JOIN projects p ON p.id = s.project_id
`

export function openDatabase(dataDir: string) {
  mkdirSync(dataDir, { recursive: true })
  const db = new Database(join(dataDir, 'agent-desk.sqlite'), { create: true })
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;

    CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL DEFAULT '',
      pairing_code_hash TEXT,
      pairing_expires_at INTEGER,
      pairing_attempts INTEGER NOT NULL DEFAULT 0,
      token_hash TEXT,
      created_at INTEGER NOT NULL,
      paired_at INTEGER,
      last_seen_at INTEGER
    );

    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      slug TEXT NOT NULL UNIQUE,
      workspace_path TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL REFERENCES projects(id),
      title TEXT NOT NULL,
      status TEXT NOT NULL CHECK (status IN ('working', 'settled')),
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );

    CREATE TABLE IF NOT EXISTS messages (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
      content TEXT NOT NULL DEFAULT '',
      tool_name TEXT,
      tool_input TEXT,
      tool_status TEXT CHECK (tool_status IS NULL OR tool_status IN ('pending', 'approved', 'denied')),
      status TEXT NOT NULL CHECK (status IN ('complete', 'streaming', 'pending')),
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_devices_token ON devices(token_hash);
    CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);
  `)
  migrate(db)
  seedIfEmpty(db)
  return db
}

function migrate(db: Database) {
  addColumn(db, 'sessions', 'engine', `engine TEXT NOT NULL DEFAULT 'mock'`)
  addColumn(db, 'sessions', 'interrupted', `interrupted INTEGER NOT NULL DEFAULT 0`)
  addColumn(db, 'sessions', 'pi_session_file', `pi_session_file TEXT`)
  addColumn(db, 'sessions', 'pi_cursor', `pi_cursor TEXT`)
  addColumn(db, 'messages', 'tool_phase', `tool_phase TEXT`)
  addColumn(db, 'messages', 'approval_id', `approval_id TEXT`)
  addColumn(db, 'messages', 'source_id', `source_id TEXT`)
  addColumn(db, 'messages', 'tool_call_id', `tool_call_id TEXT`)
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_messages_source
      ON messages(session_id, source_id)
      WHERE source_id IS NOT NULL
  `)
}

function addColumn(db: Database, table: string, column: string, definition: string) {
  const columns = db.query(`PRAGMA table_info(${table})`).all() as { name: string }[]
  if (columns.some((item) => item.name === column)) return
  db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`)
}

export function createId(prefix: string) {
  return `${prefix}_${randomBytes(9).toString('base64url')}`
}

export function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

export function hashesEqual(left: string, right: string) {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}

export function generatePairingCode() {
  const bytes = randomBytes(6)
  let raw = ''
  for (const byte of bytes) raw += ALPHABET[byte % ALPHABET.length]
  return raw
}

export function formatPairingCode(raw: string) {
  return `${raw.slice(0, 3)}-${raw.slice(3)}`
}

export function normalizePairingCode(input: string) {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function issuePairingCode(db: Database, ttlMs: number) {
  const now = Date.now()
  db.query(`DELETE FROM devices WHERE paired_at IS NULL`).run()
  const raw = generatePairingCode()
  db.query(
    `INSERT INTO devices (
      id, label, pairing_code_hash, pairing_expires_at, pairing_attempts, created_at
    ) VALUES (?, '', ?, ?, 0, ?)`,
  ).run(createId('dev'), sha256(raw), now + ttlMs, now)
  return formatPairingCode(raw)
}

export function getPendingDevice(db: Database) {
  return (
    db
      .query(
        `SELECT * FROM devices
         WHERE paired_at IS NULL AND pairing_code_hash IS NOT NULL
         ORDER BY created_at DESC
         LIMIT 1`,
      )
      .get() as DeviceRow | null
  )
}

export function registerFailedAttempt(db: Database, id: string) {
  db.query(`UPDATE devices SET pairing_attempts = pairing_attempts + 1 WHERE id = ?`).run(id)
}

export function pairDevice(db: Database, id: string, label: string, token: string) {
  const now = Date.now()
  db.query(
    `UPDATE devices
     SET label = ?,
         token_hash = ?,
         pairing_code_hash = NULL,
         pairing_expires_at = NULL,
         pairing_attempts = 0,
         paired_at = ?,
         last_seen_at = ?
     WHERE id = ?`,
  ).run(label, sha256(token), now, now, id)
  return now
}

export function revokeDevice(db: Database, id: string) {
  db.query(`UPDATE devices SET token_hash = NULL WHERE id = ?`).run(id)
}

export function findDeviceByToken(db: Database, token: string) {
  const row = db
    .query(`SELECT * FROM devices WHERE token_hash = ? AND paired_at IS NOT NULL`)
    .get(sha256(token)) as DeviceRow | null
  return row
}

export function touchDevice(db: Database, id: string) {
  const now = Date.now()
  db.query(`UPDATE devices SET last_seen_at = ? WHERE id = ?`).run(now, id)
  return now
}

export function toDeviceDTO(row: DeviceRow, lastSeenAt = row.last_seen_at): DeviceDTO {
  return {
    id: row.id,
    label: row.label,
    pairedAt: row.paired_at ?? 0,
    lastSeenAt,
  }
}

export function listProjects(db: Database): ProjectDTO[] {
  const rows = db.query(`SELECT * FROM projects ORDER BY name COLLATE NOCASE`).all() as ProjectRow[]
  return rows.map(toProjectDTO)
}

export function getProject(db: Database, id: string) {
  const row = db.query(`SELECT * FROM projects WHERE id = ?`).get(id) as ProjectRow | null
  return row ? toProjectDTO(row) : null
}

export function createProject(db: Database, name: string, workspacePath: string): ProjectDTO {
  const id = createId('proj')
  const slug = uniqueSlug(db, name)
  const createdAt = Date.now()
  db.query(
    `INSERT INTO projects (id, name, slug, workspace_path, created_at) VALUES (?, ?, ?, ?, ?)`,
  ).run(id, name, slug, workspacePath, createdAt)
  return { id, name, slug, workspacePath, createdAt }
}

export function listSessions(db: Database): SessionDTO[] {
  const rows = db.query(`${SESSION_SELECT} ORDER BY s.updated_at DESC, s.rowid DESC`).all() as SessionRow[]
  return rows.map(toSessionDTO)
}

export function getSession(db: Database, id: string) {
  const row = db.query(`${SESSION_SELECT} WHERE s.id = ?`).get(id) as SessionRow | null
  return row ? toSessionDTO(row) : null
}

export function createSession(
  db: Database,
  projectId: string,
  title: string,
  engine: 'mock' | 'pi' = 'mock',
): SessionDTO {
  const now = Date.now()
  const id = createId('sess')
  db.query(
    `INSERT INTO sessions (id, project_id, title, status, engine, interrupted, created_at, updated_at)
     VALUES (?, ?, ?, 'settled', ?, 0, ?, ?)`,
  ).run(id, projectId, title, engine, now, now)
  const session = getSession(db, id)
  if (!session) throw new Error('Session insert did not persist.')
  return session
}

export function renameSession(db: Database, id: string, title: string) {
  const now = Date.now()
  db.query(`UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?`).run(title, now, id)
  return getSession(db, id)
}

export function setSessionStatus(db: Database, id: string, status: SessionStatus, title?: string) {
  const now = Date.now()
  if (title) {
    db.query(`UPDATE sessions SET status = ?, title = ?, updated_at = ? WHERE id = ?`).run(
      status,
      title,
      now,
      id,
    )
  } else {
    db.query(`UPDATE sessions SET status = ?, updated_at = ? WHERE id = ?`).run(status, now, id)
  }
  return getSession(db, id)
}

export function listMessages(db: Database, sessionId: string): MessageDTO[] {
  const rows = db
    .query(
      `SELECT * FROM messages WHERE session_id = ? ORDER BY created_at ASC, rowid ASC`,
    )
    .all(sessionId) as MessageRow[]
  return rows.map(toMessageDTO)
}

export function getMessage(db: Database, id: string) {
  const row = db.query(`SELECT * FROM messages WHERE id = ?`).get(id) as MessageRow | null
  return row ? toMessageDTO(row) : null
}

export function insertMessage(
  db: Database,
  input: {
    id?: string
    sessionId: string
    role: MessageRole
    content?: string
    toolName?: string | null
    toolInput?: ToolInput | null
    toolStatus?: ToolStatus | null
    toolPhase?: 'awaiting_approval' | 'executing' | null
    approvalId?: string | null
    sourceId?: string | null
    toolCallId?: string | null
    status: MessageStatus
    createdAt?: number
  },
): MessageDTO {
  const id = input.id ?? createId('msg')
  const createdAt = input.createdAt ?? Date.now()
  db.query(
    `INSERT INTO messages (
      id, session_id, role, content, tool_name, tool_input, tool_status, tool_phase,
      approval_id, source_id, tool_call_id, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.sessionId,
    input.role,
    input.content ?? '',
    input.toolName ?? null,
    input.toolInput ? JSON.stringify(input.toolInput) : null,
    input.toolStatus ?? null,
    input.toolPhase ?? null,
    input.approvalId ?? null,
    input.sourceId ?? null,
    input.toolCallId ?? null,
    input.status,
    createdAt,
  )
  const message = getMessage(db, id)
  if (!message) throw new Error('Message insert did not persist.')
  return message
}

export function appendMessageContent(db: Database, id: string, delta: string) {
  db.query(`UPDATE messages SET content = content || ? WHERE id = ?`).run(delta, id)
}

export function completeMessage(db: Database, id: string) {
  db.query(`UPDATE messages SET status = 'complete' WHERE id = ?`).run(id)
  return getMessage(db, id)
}

export function resolveToolMessage(db: Database, id: string, status: 'approved' | 'denied', output: string) {
  const result = db
    .query(
      `UPDATE messages
       SET tool_status = ?, content = ?, status = 'complete'
       WHERE id = ? AND tool_status = 'pending'`,
    )
    .run(status, output, id)
  if (result.changes !== 1) return null
  return getMessage(db, id)
}

export function getMessageBySource(db: Database, sessionId: string, sourceId: string) {
  const row = db
    .query(`SELECT * FROM messages WHERE session_id = ? AND source_id = ?`)
    .get(sessionId, sourceId) as MessageRow | null
  return row ? toMessageDTO(row) : null
}

export function getMessageByToolCall(db: Database, sessionId: string, toolCallId: string) {
  const row = db
    .query(`SELECT * FROM messages WHERE session_id = ? AND tool_call_id = ? ORDER BY created_at ASC LIMIT 1`)
    .get(sessionId, toolCallId) as MessageRow | null
  return row ? toMessageDTO(row) : null
}

export function getMessageByApproval(db: Database, approvalId: string) {
  const row = db.query(`SELECT * FROM messages WHERE approval_id = ?`).get(approvalId) as MessageRow | null
  return row ? toMessageDTO(row) : null
}

export function updateMessageById(
  db: Database,
  id: string,
  patch: {
    content?: string
    role?: MessageRole
    toolName?: string | null
    toolInput?: ToolInput | null
    toolStatus?: ToolStatus | null
    toolPhase?: 'awaiting_approval' | 'executing' | null
    approvalId?: string | null
    status?: MessageStatus
    sourceId?: string | null
  },
) {
  const current = getMessage(db, id)
  if (!current) return null
  db.query(
    `UPDATE messages
     SET content = ?, role = ?, tool_name = ?, tool_input = ?, tool_status = ?, tool_phase = ?,
         approval_id = ?, status = ?, source_id = ?
     WHERE id = ?`,
  ).run(
    patch.content ?? current.content,
    patch.role ?? current.role,
    patch.toolName === undefined ? current.toolName : patch.toolName,
    patch.toolInput === undefined ? (current.toolInput ? JSON.stringify(current.toolInput) : null) : patch.toolInput ? JSON.stringify(patch.toolInput) : null,
    patch.toolStatus === undefined ? current.toolStatus : patch.toolStatus,
    patch.toolPhase === undefined ? current.toolPhase : patch.toolPhase,
    patch.approvalId === undefined ? current.approvalId : patch.approvalId,
    patch.status ?? current.status,
    patch.sourceId === undefined ? current.sourceId : patch.sourceId,
    id,
  )
  return getMessage(db, id)
}

export function setSessionPi(db: Database, id: string, file: string | null, cursor: string | null) {
  db.query(`UPDATE sessions SET pi_session_file = ?, pi_cursor = ? WHERE id = ?`).run(file, cursor, id)
  return getSession(db, id)
}

export function setSessionCursor(db: Database, id: string, cursor: string) {
  db.query(`UPDATE sessions SET pi_cursor = ? WHERE id = ?`).run(cursor, id)
}

export function markInterruptedPiRuns(db: Database) {
  const rows = db
    .query(`SELECT id FROM sessions WHERE engine = 'pi' AND status = 'working'`)
    .all() as { id: string }[]
  for (const row of rows) {
    db.query(
      `UPDATE messages
       SET tool_status = 'denied', tool_phase = NULL, status = 'complete',
           content = CASE WHEN content = '' THEN ? ELSE content END
       WHERE session_id = ? AND role = 'tool' AND tool_status = 'pending'`,
    ).run('Interrupted by a restart. This tool was not run again.', row.id)
    db.query(`UPDATE sessions SET status = 'settled', interrupted = 1, updated_at = ? WHERE id = ?`).run(Date.now(), row.id)
  }
  return rows.length
}

export function clearInterrupted(db: Database, id: string) {
  db.query(`UPDATE sessions SET interrupted = 0 WHERE id = ?`).run(id)
}

export function hasPendingTool(db: Database, sessionId: string) {
  const row = db
    .query(
      `SELECT id FROM messages
       WHERE session_id = ? AND role = 'tool' AND tool_status = 'pending'
       LIMIT 1`,
    )
    .get(sessionId) as { id: string } | null
  return row !== null
}

function toProjectDTO(row: ProjectRow): ProjectDTO {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    workspacePath: row.workspace_path,
    createdAt: row.created_at,
  }
}

function toSessionDTO(row: SessionRow): SessionDTO {
  return {
    id: row.id,
    projectId: row.project_id,
    projectName: row.project_name,
    projectSlug: row.project_slug,
    workspacePath: row.workspace_path,
    title: row.title,
    status: row.status,
    engine: row.engine === 'pi' ? 'pi' : 'mock',
    interrupted: row.interrupted === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function toMessageDTO(row: MessageRow): MessageDTO {
  let toolInput: ToolInput | null = null
  if (row.tool_input) {
    try {
      const parsed = JSON.parse(row.tool_input) as unknown
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) toolInput = parsed as ToolInput
    } catch {
      toolInput = null
    }
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    toolName: row.tool_name,
    toolInput,
    toolStatus: row.tool_status,
    toolPhase: row.tool_phase,
    approvalId: row.approval_id,
    sourceId: row.source_id,
    status: row.status,
    createdAt: row.created_at,
  }
}

function uniqueSlug(db: Database, name: string) {
  const base = slugify(name)
  let slug = base
  let n = 2
  while (db.query(`SELECT 1 AS ok FROM projects WHERE slug = ?`).get(slug)) {
    slug = `${base}-${n}`
    n += 1
  }
  return slug
}

function slugify(name: string) {
  const slug = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug || 'project'
}

function seedIfEmpty(db: Database) {
  const row = db.query(`SELECT COUNT(*) AS n FROM projects`).get() as { n: number }
  if (row.n > 0) return

  const now = Date.now()
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour

  const insertProject = db.query(
    `INSERT INTO projects (id, name, slug, workspace_path, created_at) VALUES (?, ?, ?, ?, ?)`,
  )
  const insertSession = db.query(
    `INSERT INTO sessions (id, project_id, title, status, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
  )
  const insertMessage = db.query(
    `INSERT INTO messages (
      id, session_id, role, content, tool_name, tool_input, tool_status, status, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  )

  const tx = db.transaction(() => {
    insertProject.run('proj_agent_desk', 'Agent Desk', 'agent-desk', '~/code/agent-desk', now - 12 * day)
    insertProject.run('proj_lighthouse', 'Lighthouse', 'lighthouse', '~/code/lighthouse', now - 40 * day)
    insertProject.run('proj_field_notes', 'Field notes', 'field-notes', '~/notes/field', now - 6 * day)

    insertSession.run(
      'sess_pairing',
      'proj_agent_desk',
      'Pairing and the shell gate',
      'working',
      now - 2 * minute,
      now - 2 * minute,
    )
    insertSession.run(
      'sess_flaky',
      'proj_lighthouse',
      'Flaky hero screenshot',
      'settled',
      now - 26 * minute,
      now - 26 * minute,
    )
    insertSession.run(
      'sess_layout',
      'proj_agent_desk',
      'Three-pane layout notes',
      'settled',
      now - 3 * hour,
      now - 3 * hour,
    )
    insertSession.run(
      'sess_changelog',
      'proj_lighthouse',
      '0.4 changelog',
      'settled',
      now - 26 * hour,
      now - 26 * hour,
    )
    insertSession.run(
      'sess_review',
      'proj_field_notes',
      'Monday review',
      'settled',
      now - 4 * day,
      now - 4 * day,
    )

    insertMessage.run(
      'msg_pairing_user',
      'sess_pairing',
      'user',
      'Run the server tests and tell me what failed.',
      null,
      null,
      null,
      'complete',
      now - 2 * minute - 20_000,
    )
    insertMessage.run(
      'msg_pairing_assistant',
      'sess_pairing',
      'assistant',
      [
        'I am going to run the server tests in `~/code/agent-desk`. Nothing starts until you approve the shell card.',
        '',
        '**You asked**',
        '',
        'Run the server tests and tell me what failed.',
      ].join('\n'),
      null,
      null,
      null,
      'complete',
      now - 2 * minute - 10_000,
    )
    insertMessage.run(
      'msg_pairing_tool',
      'sess_pairing',
      'tool',
      '',
      'shell',
      JSON.stringify({ command: 'bun test', cwd: '~/code/agent-desk' }),
      'pending',
      'pending',
      now - 2 * minute,
    )

    insertMessage.run(
      'msg_flaky_user',
      'sess_flaky',
      'user',
      'The hero screenshot test failed again on the narrow viewport. What moved?',
      null,
      null,
      null,
      'complete',
      now - 26 * minute - 40_000,
    )
    insertMessage.run(
      'msg_flaky_assistant',
      'sess_flaky',
      'assistant',
      [
        'The hero shot still drifts by about 2px at 390px wide.',
        '',
        "I compared yesterday's capture with the one from this morning. The masthead crop is the only region that moves.",
        '',
        'I would re-run the screenshot job next. That call would wait for approval, same as any other shell command.',
      ].join('\n'),
      null,
      null,
      null,
      'complete',
      now - 26 * minute,
    )

    insertMessage.run(
      'msg_layout_user',
      'sess_layout',
      'user',
      'Sketch the three panes and which shortcuts open a surface.',
      null,
      null,
      null,
      'complete',
      now - 3 * hour - 60_000,
    )
    insertMessage.run(
      'msg_layout_assistant',
      'sess_layout',
      'assistant',
      [
        'The shell is three columns on a charcoal ground (`#1a1b1e`).',
        '',
        '**Columns**',
        '- Sessions, split into Working and Settled',
        '- Transcript, with the composer pinned to the bottom',
        '- Surfaces, opened from the list or a single key',
        '',
        '| Surface | Key | In this build |',
        '| --- | --- | --- |',
        '| Browser | B | Empty panel |',
        '| Terminal | T | Empty panel |',
        '| Files | F | Empty panel |',
        '| Diff | D | Empty panel |',
        '| Pull request | P | Empty panel |',
        '',
        'The composer placeholder mentions `@` files, `$` skills, and `/` commands. This desk expects [Bun](https://bun.sh) on the machine that runs the server.',
      ].join('\n'),
      null,
      null,
      null,
      'complete',
      now - 3 * hour,
    )

    insertMessage.run(
      'msg_changelog_user',
      'sess_changelog',
      'user',
      'Draft the 0.4 notes for the local desk.',
      null,
      null,
      null,
      'complete',
      now - 26 * hour - 60_000,
    )
    insertMessage.run(
      'msg_changelog_assistant',
      'sess_changelog',
      'assistant',
      [
        '## 0.4',
        '',
        '**Shipped**',
        '- Pairing codes rotate when they are used or when they expire',
        '- The transcript can pause on a shell call and resume after a decision',
        '',
        '| Area | Change |',
        '| --- | --- |',
        '| Auth | One-time code, then an HTTP-only cookie |',
        '| Stream | Server-sent events from the mock agent |',
        '| Data | SQLite file under `data/` |',
        '',
        'Nothing in this version dials a remote database.',
      ].join('\n'),
      null,
      null,
      null,
      'complete',
      now - 26 * hour,
    )

    insertMessage.run(
      'msg_review_user',
      'sess_review',
      'user',
      'Leave a short Monday note.',
      null,
      null,
      null,
      'complete',
      now - 4 * day - 60_000,
    )
    insertMessage.run(
      'msg_review_assistant',
      'sess_review',
      'assistant',
      [
        '**Monday**',
        '',
        '- Ship the desk shell before wiring a real agent CLI',
        '- Keep a phone layout as a later collapse of these same columns',
        '',
        'Parked for now: tunnels, a real terminal, and git.',
      ].join('\n'),
      null,
      null,
      null,
      'complete',
      now - 4 * day,
    )
  })

  tx()
}
