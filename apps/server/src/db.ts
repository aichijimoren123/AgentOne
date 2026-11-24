import { mkdirSync } from 'node:fs'
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { basename, join } from 'node:path'
import { Database } from 'bun:sqlite'
import { isApprovalMode } from './permissions.ts'
import type {
  ApprovalMode,
  AttachmentDTO,
  DeviceDTO,
  MessageDTO,
  MessageRole,
  MessageStatus,
  ProjectDTO,
  RunKind,
  WakeTag,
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
  created_at: number
  updated_at: number
  project_name: string
  project_slug: string
  workspace_path: string
  wake_enabled: number
  approval_mode: string | null
  last_wake_at: number | null
  run_kind: RunKind | null
}

type MessageRow = {
  id: string
  session_id: string
  role: MessageRole
  content: string
  tool_name: string | null
  tool_input: string | null
  tool_status: ToolStatus | null
  status: MessageStatus
  attachments: string | null
  created_at: number
  display_order: number
  item_order: number
  source_id: string | null
  source_entry_id: string | null
  item_key: string | null
  wake: string | null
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
    s.created_at,
    s.updated_at,
    p.name AS project_name,
    p.slug AS project_slug,
    p.workspace_path,
    s.wake_enabled,
    s.approval_mode,
    s.last_wake_at,
    s.run_kind
  FROM sessions s
  JOIN projects p ON p.id = s.project_id
`

/** Paired browsers. Shared by the standalone desk and the hub. */
const DEVICES_DDL = `CREATE TABLE IF NOT EXISTS devices (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL DEFAULT '',
      pairing_code_hash TEXT,
      pairing_expires_at INTEGER,
      pairing_attempts INTEGER NOT NULL DEFAULT 0,
      token_hash TEXT,
      created_at INTEGER NOT NULL,
      paired_at INTEGER,
      last_seen_at INTEGER
    );`

const SETTINGS_DDL = 'CREATE TABLE IF NOT EXISTS desk_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);'

/** Web Push subscriptions, per paired device. */
const PUSH_DDL = `CREATE TABLE IF NOT EXISTS push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      device_id TEXT NOT NULL REFERENCES devices(id),
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      last_sent_at INTEGER,
      failures INTEGER NOT NULL DEFAULT 0
    );`

/**
 * The hub's database: paired devices, joined terminals, push subscriptions, and settings (VAPID
 * keys). No chats: those stay on the terminals.
 */
export function openHubDatabase(dataDir: string) {
  mkdirSync(dataDir, { recursive: true })
  const db = new Database(join(dataDir, 'agent-desk-hub.sqlite'), { create: true })
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
    ${DEVICES_DDL}
    ${SETTINGS_DDL}
    ${PUSH_DDL}
    CREATE INDEX IF NOT EXISTS idx_devices_token ON devices(token_hash);
    CREATE TABLE IF NOT EXISTS terminals (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      platform TEXT NOT NULL DEFAULT '',
      version TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER
    );
  `)
  return db
}

/** Bump when the chat tables change shape. Older chat data is dropped; paired devices are kept. */
const SCHEMA_VERSION = 2

export function openDatabase(dataDir: string, defaultWorkspace: string) {
  mkdirSync(dataDir, { recursive: true })
  const db = new Database(join(dataDir, 'agent-desk.sqlite'), { create: true })
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA foreign_keys = ON;
  `)

  const { user_version: version } = db.query(`PRAGMA user_version`).get() as { user_version: number }
  if (version < SCHEMA_VERSION) {
    // v1 held mock-agent transcripts that a real agent has no context for.
    db.exec(`
      DROP TABLE IF EXISTS messages;
      DROP TABLE IF EXISTS sessions;
      DROP TABLE IF EXISTS projects;
      PRAGMA user_version = ${SCHEMA_VERSION};
    `)
  }

  db.exec(`
    ${DEVICES_DDL}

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
      pi_session_file TEXT,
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
      attachments TEXT,
      tool_status TEXT CHECK (
        tool_status IS NULL OR tool_status IN ('pending', 'running', 'done', 'error', 'denied')
      ),
      status TEXT NOT NULL CHECK (status IN ('complete', 'streaming', 'pending')),
      created_at INTEGER NOT NULL
    );

    CREATE INDEX IF NOT EXISTS idx_devices_token ON devices(token_hash);
    CREATE INDEX IF NOT EXISTS idx_sessions_updated ON sessions(updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session_id, created_at);
  `)
  // Added after v2 shipped; old databases get the column in place.
  const columns = db.query(`PRAGMA table_info(messages)`).all() as { name: string }[]
  if (!columns.some((column) => column.name === 'attachments')) {
    db.exec(`ALTER TABLE messages ADD COLUMN attachments TEXT`)
  }
  dropSshHosts(db)
  migrateDisplayProjection(db)
  migrateWake(db)
  settleInterruptedWork(db)
  const { n } = db.query(`SELECT COUNT(*) AS n FROM projects`).get() as { n: number }
  if (n === 0) createProject(db, basename(defaultWorkspace) || 'Workspace', defaultWorkspace)
  return db
}

/**
 * SSH remote projects were removed: a machine with work on it runs its own terminal instead. A project
 * that was on a host keeps its chats, with a path no folder here has, so nothing runs in a local folder
 * that happens to share the host's path.
 */
function dropSshHosts(db: Database) {
  const columns = db.query(`PRAGMA table_info(projects)`).all() as { name: string }[]
  if (!columns.some((column) => column.name === 'host')) return
  db.exec(`
    UPDATE projects SET workspace_path = 'ssh://' || host || workspace_path WHERE host IS NOT NULL;
    ALTER TABLE projects DROP COLUMN host;
  `)
}

/** A previous server process died mid-turn. Nothing it started is still running. */
function settleInterruptedWork(db: Database) {
  db.exec(`
    UPDATE messages
    SET tool_status = 'error',
        status = 'complete',
        content = CASE WHEN content = '' THEN 'Interrupted: the server stopped before this finished.' ELSE content END
    WHERE role = 'tool' AND tool_status IN ('pending', 'running');
    UPDATE messages SET status = 'complete' WHERE status != 'complete';
    UPDATE sessions SET status = 'settled', run_kind = NULL WHERE status = 'working';
  `)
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
  return db
    .query(
      `SELECT * FROM devices
         WHERE paired_at IS NULL AND pairing_code_hash IS NOT NULL
         ORDER BY created_at DESC
         LIMIT 1`,
    )
    .get() as DeviceRow | null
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
  db.transaction(() => {
    db.query(`UPDATE devices SET token_hash = NULL WHERE id = ?`).run(id)
    // A signed-out browser gets no more notifications.
    db.query(`DELETE FROM push_subscriptions WHERE device_id = ?`).run(id)
  })()
}

export function findDeviceByToken(db: Database, token: string) {
  const row = db
    .query(`SELECT * FROM devices WHERE token_hash = ? AND paired_at IS NOT NULL`)
    .get(sha256(token)) as DeviceRow | null
  return row
}

/** Devices that are paired and not revoked, most recently seen first. */
export function listDevices(db: Database): DeviceDTO[] {
  const rows = db
    .query(
      `SELECT * FROM devices
       WHERE paired_at IS NOT NULL AND token_hash IS NOT NULL
       ORDER BY COALESCE(last_seen_at, paired_at) DESC`,
    )
    .all() as DeviceRow[]
  return rows.map((row) => toDeviceDTO(row))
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
  db.query(`INSERT INTO projects (id, name, slug, workspace_path, created_at) VALUES (?, ?, ?, ?, ?)`).run(
    id,
    name,
    slug,
    workspacePath,
    createdAt,
  )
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

export function getSessionByPiFile(db: Database, file: string) {
  const row = db.query(`${SESSION_SELECT} WHERE s.pi_session_file = ?`).get(file) as SessionRow | null
  return row ? toSessionDTO(row) : null
}

export function createSession(
  db: Database,
  projectId: string,
  title: string,
  approvalMode: ApprovalMode = 'ask',
): SessionDTO {
  const now = Date.now()
  const id = createId('sess')
  db.query(
    `INSERT INTO sessions (id, project_id, title, status, approval_mode, created_at, updated_at)
     VALUES (?, ?, ?, 'settled', ?, ?, ?)`,
  ).run(id, projectId, title, approvalMode, now, now)
  const session = getSession(db, id)
  if (!session) throw new Error('Session insert did not persist.')
  return session
}

export function createSessionWithFile(
  db: Database,
  input: { projectId: string; title: string; piSessionFile: string; createdAt: number; updatedAt: number },
): SessionDTO {
  const id = createId('sess')
  db.query(
    `INSERT INTO sessions (id, project_id, title, status, pi_session_file, created_at, updated_at)
     VALUES (?, ?, ?, 'settled', ?, ?, ?)`,
  ).run(id, input.projectId, input.title, input.piSessionFile, input.createdAt, input.updatedAt)
  const session = getSession(db, id)
  if (!session) throw new Error('Session insert did not persist.')
  return session
}

export function touchSessionUpdatedAt(db: Database, id: string, updatedAt: number) {
  db.query(`UPDATE sessions SET updated_at = ? WHERE id = ?`).run(updatedAt, id)
}

export function renameSession(db: Database, id: string, title: string) {
  const now = Date.now()
  db.query(`UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?`).run(title, now, id)
  return getSession(db, id)
}

/** Whether background events may make this chat speak up. Does not touch `updated_at` (list order). */
export function setSessionWake(db: Database, id: string, enabled: boolean) {
  db.query(`UPDATE sessions SET wake_enabled = ? WHERE id = ?`).run(enabled ? 1 : 0, id)
  return getSession(db, id)
}

/** How file edits and shell commands are approved during user turns in this chat. Does not touch `updated_at`. */
export function setSessionApprovalMode(db: Database, id: string, mode: ApprovalMode) {
  db.query(`UPDATE sessions SET approval_mode = ? WHERE id = ?`).run(mode, id)
  return getSession(db, id)
}

export function deleteSession(
  db: Database,
  id: string,
): { piSessionFile: string | null; attachments: AttachmentDTO[] } | null {
  const existing = getSession(db, id)
  if (!existing) return null
  const piSessionFile = getPiSessionFile(db, id)
  const attachments = listMessages(db, id).flatMap((message) => message.attachments)
  db.transaction(() => {
    db.query(`DELETE FROM display_sources WHERE session_id = ?`).run(id)
    db.query(`DELETE FROM wake_events WHERE session_id = ?`).run(id)
    db.query(`DELETE FROM wake_schedules WHERE session_id = ?`).run(id)
    db.query(`DELETE FROM webhooks WHERE session_id = ?`).run(id)
    db.query(`DELETE FROM tasks WHERE session_id = ?`).run(id)
    db.query(`DELETE FROM messages WHERE session_id = ?`).run(id)
    db.query(`DELETE FROM sessions WHERE id = ?`).run(id)
  })()
  return { piSessionFile, attachments }
}

/** `kind` says what the chat is busy with while `working`; it is cleared when it settles. */
export function setSessionStatus(
  db: Database,
  id: string,
  status: SessionStatus,
  title?: string,
  kind: RunKind = 'turn',
) {
  const now = Date.now()
  const runKind = status === 'working' ? kind : null
  if (title) {
    db.query(`UPDATE sessions SET status = ?, run_kind = ?, title = ?, updated_at = ? WHERE id = ?`).run(
      status,
      runKind,
      title,
      now,
      id,
    )
  } else {
    db.query(`UPDATE sessions SET status = ?, run_kind = ?, updated_at = ? WHERE id = ?`).run(status, runKind, now, id)
  }
  return getSession(db, id)
}

/** The chat spoke up on its own; browsers show it as unread until someone opens it. */
export function markSessionWoke(db: Database, id: string, at: number) {
  db.query(`UPDATE sessions SET last_wake_at = ? WHERE id = ?`).run(at, id)
  return getSession(db, id)
}

export function listMessages(db: Database, sessionId: string): MessageDTO[] {
  const rows = db
    .query(`SELECT * FROM messages WHERE session_id = ? ORDER BY display_order ASC, item_order ASC, rowid ASC`)
    .all(sessionId) as MessageRow[]
  return rows.map(toMessageDTO)
}

export function listSourceMessages(db: Database, sourceId: string): MessageDTO[] {
  return db
    .query<MessageRow, [string]>('SELECT * FROM messages WHERE source_id = ? ORDER BY item_order ASC, rowid ASC')
    .all(sourceId)
    .map(toMessageDTO)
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
    attachments?: AttachmentDTO[]
    status: MessageStatus
    createdAt?: number
    order?: { group: number; position: number }
    projection?: { sourceId: string; sourceEntryId: string | null; key: string }
    /** Set on rows a background event made the chat write. */
    wake?: WakeTag | null
  },
): MessageDTO {
  const id = input.id ?? createId('msg')
  const createdAt = input.createdAt ?? nextMessageTime()
  db.query(
    `INSERT INTO messages (
      id, session_id, role, content, tool_name, tool_input, tool_status, attachments, status, created_at,
      display_order, item_order, source_id, source_entry_id, item_key, wake
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.sessionId,
    input.role,
    input.content ?? '',
    input.toolName ?? null,
    input.toolInput ? JSON.stringify(input.toolInput) : null,
    input.toolStatus ?? null,
    input.attachments?.length ? JSON.stringify(input.attachments) : null,
    input.status,
    createdAt,
    input.order?.group ?? nextDisplayOrder(db, input.sessionId),
    input.order?.position ?? 0,
    input.projection?.sourceId ?? null,
    input.projection?.sourceEntryId ?? null,
    input.projection?.key ?? null,
    input.wake ? JSON.stringify(input.wake) : null,
  )
  const message = getMessage(db, id)
  if (!message) throw new Error('Message insert did not persist.')
  return message
}

let lastMessageTime = 0

/** Strictly increasing, so a fast agent's tool call and the reply after it never tie on `createdAt`. */
function nextMessageTime() {
  lastMessageTime = Math.max(Date.now(), lastMessageTime + 1)
  return lastMessageTime
}

export function appendMessageContent(db: Database, id: string, delta: string) {
  db.query(`UPDATE messages SET content = content || ? WHERE id = ?`).run(delta, id)
}

export function completeMessage(db: Database, id: string) {
  db.query(`UPDATE messages SET status = 'complete' WHERE id = ?`).run(id)
  return getMessage(db, id)
}

/** Moves a tool call to a new state. `content` (the tool's output) is left alone when omitted. */
export function updateToolMessage(
  db: Database,
  id: string,
  toolStatus: ToolStatus,
  content?: string,
): MessageDTO | null {
  const status: MessageStatus =
    toolStatus === 'pending' ? 'pending' : toolStatus === 'running' ? 'streaming' : 'complete'
  if (content === undefined) {
    db.query(`UPDATE messages SET tool_status = ?, status = ? WHERE id = ?`).run(toolStatus, status, id)
  } else {
    db.query(`UPDATE messages SET tool_status = ?, status = ?, content = ? WHERE id = ?`).run(
      toolStatus,
      status,
      content,
      id,
    )
  }
  return getMessage(db, id)
}

export function setPiSessionFile(db: Database, sessionId: string, file: string) {
  db.query(`UPDATE sessions SET pi_session_file = ? WHERE id = ?`).run(file, sessionId)
}

/** The model the user last picked in this chat, so a background wake can answer with the same one. */
export function setSessionModel(db: Database, sessionId: string, model: string) {
  db.query(`UPDATE sessions SET last_model = ? WHERE id = ?`).run(model, sessionId)
}

export function getSessionModel(db: Database, sessionId: string) {
  const row = db.query(`SELECT last_model FROM sessions WHERE id = ?`).get(sessionId) as {
    last_model: string | null
  } | null
  return row?.last_model ?? null
}

export function getPiSessionFile(db: Database, sessionId: string) {
  const row = db.query(`SELECT pi_session_file FROM sessions WHERE id = ?`).get(sessionId) as {
    pi_session_file: string | null
  } | null
  return row?.pi_session_file ?? null
}

export type PiSyncState = {
  file: string | null
  offset: number
  mtime: number
  leafId: string | null
}

export function getPiSyncState(db: Database, sessionId: string): PiSyncState | null {
  const row = db
    .query(`SELECT pi_session_file, pi_sync_offset, pi_sync_mtime, pi_leaf_id FROM sessions WHERE id = ?`)
    .get(sessionId) as {
    pi_session_file: string | null
    pi_sync_offset: number
    pi_sync_mtime: number
    pi_leaf_id: string | null
  } | null
  if (!row) return null
  return {
    file: row.pi_session_file,
    offset: row.pi_sync_offset ?? 0,
    mtime: row.pi_sync_mtime ?? 0,
    leafId: row.pi_leaf_id ?? null,
  }
}

export function setPiSyncState(
  db: Database,
  sessionId: string,
  state: { offset: number; mtime: number; leafId: string | null },
) {
  db.query(`UPDATE sessions SET pi_sync_offset = ?, pi_sync_mtime = ?, pi_leaf_id = ? WHERE id = ?`).run(
    state.offset,
    state.mtime,
    state.leafId,
    sessionId,
  )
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
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    wakeEnabled: row.wake_enabled !== 0,
    approvalMode: isApprovalMode(row.approval_mode) ? row.approval_mode : 'ask',
    lastWakeAt: row.last_wake_at,
    runKind: row.run_kind,
  }
}

function toMessageDTO(row: MessageRow): MessageDTO {
  let toolInput: ToolInput | null = null
  if (row.tool_input) {
    try {
      const parsed: unknown = JSON.parse(row.tool_input)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) toolInput = parsed as ToolInput
    } catch {
      toolInput = null
    }
  }
  let attachments: AttachmentDTO[] = []
  if (row.attachments) {
    try {
      const parsed: unknown = JSON.parse(row.attachments)
      if (Array.isArray(parsed)) {
        attachments = (parsed as Partial<AttachmentDTO>[]).map((item) => ({
          id: String(item.id),
          mimeType: String(item.mimeType),
          name: item.name ?? null,
          size: item.size ?? 0,
        }))
      }
    } catch {
      attachments = []
    }
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    attachments,
    toolName: row.tool_name,
    toolInput,
    toolStatus: row.tool_status,
    status: row.status,
    createdAt: row.created_at,
    order: { group: row.display_order, position: row.item_order },
    ...(row.wake ? { wake: parseWakeTag(row.wake) } : {}),
    ...(row.source_id && row.item_key
      ? { projection: { sourceId: row.source_id, sourceEntryId: row.source_entry_id, key: row.item_key } }
      : {}),
  }
}

function parseWakeTag(raw: string): WakeTag | undefined {
  try {
    const tag = JSON.parse(raw) as WakeTag
    return typeof tag.batchId === 'string' && typeof tag.summary === 'string' ? tag : undefined
  } catch {
    return undefined
  }
}

/** Moves a row to the end of the transcript (a message that waited for a background turn to finish). */
export function moveMessageToEnd(db: Database, id: string, status: MessageStatus) {
  const message = getMessage(db, id)
  if (!message) return null
  db.query(`UPDATE messages SET display_order = ?, status = ? WHERE id = ?`).run(
    nextDisplayOrder(db, message.sessionId),
    status,
    id,
  )
  return getMessage(db, id)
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

/** Additive migration: never increment the historical destructive v2 migration. */
function migrateDisplayProjection(db: Database) {
  db.transaction(() => {
    const columns = db.query<{ name: string }, []>('PRAGMA table_info(messages)').all()
    const additions = [
      ['display_order', 'INTEGER NOT NULL DEFAULT 0'],
      ['item_order', 'INTEGER NOT NULL DEFAULT 0'],
      ['source_id', 'TEXT'],
      ['source_entry_id', 'TEXT'],
      ['item_key', 'TEXT'],
    ]
    for (const [name, type] of additions) {
      if (!columns.some((column) => column.name === name)) db.exec(`ALTER TABLE messages ADD COLUMN ${name} ${type}`)
    }
    if (!columns.some((column) => column.name === 'display_order')) {
      db.exec('UPDATE messages SET display_order = rowid')
    }
    db.exec(`CREATE TABLE IF NOT EXISTS display_sources (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      entry_id TEXT,
      display_order INTEGER NOT NULL,
      snapshot TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_display_source_item ON messages(source_id, item_key);
    CREATE INDEX IF NOT EXISTS idx_display_sources_session ON display_sources(session_id);`)
  })()
}

/** The wake queue. Adding a status means rebuilding it, since SQLite cannot alter a CHECK. */
const WAKE_COLUMNS = [
  'id',
  'session_id',
  'source',
  'dedupe_key',
  'summary',
  'payload',
  'occurred_at',
  'available_at',
  'expires_at',
  'status',
  'attempts',
  'batch_id',
  'hold',
  'reason',
  'error',
  'created_at',
  'finished_at',
]
const wakeTable = (name: string) => `CREATE TABLE ${name} (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id),
  source TEXT NOT NULL CHECK (source IN ('manual', 'schedule', 'webhook', 'task')),
  dedupe_key TEXT NOT NULL,
  summary TEXT NOT NULL,
  payload TEXT,
  occurred_at INTEGER NOT NULL,
  available_at INTEGER NOT NULL,
  expires_at INTEGER,
  status TEXT NOT NULL CHECK (status IN (
    'pending', 'judging', 'speaking', 'silent', 'suppressed', 'notified', 'failed', 'expired', 'cancelled'
  )),
  attempts INTEGER NOT NULL DEFAULT 0,
  batch_id TEXT,
  hold TEXT CHECK (hold IS NULL OR hold IN ('quiet-hours', 'chat-limit', 'daily-limit')),
  reason TEXT,
  error TEXT,
  created_at INTEGER NOT NULL,
  finished_at INTEGER
)`

/**
 * The wake queue, desk settings, and two session columns: the model a chat last used and whether it
 * may speak up on its own. Never drops rows: an older queue is copied into the new shape.
 */
function migrateWake(db: Database) {
  db.transaction(() => {
    const columns = db.query<{ name: string }, []>('PRAGMA table_info(sessions)').all()
    if (!columns.some((column) => column.name === 'last_model'))
      db.exec('ALTER TABLE sessions ADD COLUMN last_model TEXT')
    if (!columns.some((column) => column.name === 'wake_enabled')) {
      db.exec('ALTER TABLE sessions ADD COLUMN wake_enabled INTEGER NOT NULL DEFAULT 1')
    }
    db.exec(SETTINGS_DDL)

    const existing = db
      .query<{ sql: string }, []>(`SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'wake_events'`)
      .get()
    if (!existing) {
      db.exec(wakeTable('wake_events'))
    } else if (!existing.sql.includes(`'suppressed'`)) {
      const kept = db
        .query<{ name: string }, []>('PRAGMA table_info(wake_events)')
        .all()
        .map((column) => column.name)
      const shared = WAKE_COLUMNS.filter((column) => kept.includes(column)).join(', ')
      db.exec(`DROP TABLE IF EXISTS wake_events_next;
        ${wakeTable('wake_events_next')};
        INSERT INTO wake_events_next (${shared}) SELECT ${shared} FROM wake_events;
        DROP TABLE wake_events;
        ALTER TABLE wake_events_next RENAME TO wake_events;`)
    }
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_wake_dedupe ON wake_events(session_id, dedupe_key);
    CREATE INDEX IF NOT EXISTS idx_wake_status ON wake_events(status, available_at);
    CREATE INDEX IF NOT EXISTS idx_wake_batch ON wake_events(batch_id);
    CREATE TABLE IF NOT EXISTS wake_schedules (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      note TEXT NOT NULL,
      spec TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      next_run_at INTEGER,
      last_run_at INTEGER,
      run_count INTEGER NOT NULL DEFAULT 0,
      created_by TEXT NOT NULL CHECK (created_by IN ('user', 'model')),
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_schedules_due ON wake_schedules(enabled, next_run_at);
    CREATE INDEX IF NOT EXISTS idx_schedules_session ON wake_schedules(session_id);
    CREATE TABLE IF NOT EXISTS webhooks (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      name TEXT NOT NULL,
      secret TEXT NOT NULL,
      urgent INTEGER NOT NULL DEFAULT 0,
      enabled INTEGER NOT NULL DEFAULT 1,
      use_count INTEGER NOT NULL DEFAULT 0,
      last_used_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_webhooks_session ON webhooks(session_id);
    CREATE TABLE IF NOT EXISTS tasks (
      id TEXT PRIMARY KEY,
      session_id TEXT NOT NULL REFERENCES sessions(id),
      command TEXT NOT NULL,
      note TEXT NOT NULL,
      origin TEXT NOT NULL CHECK (origin IN ('agent', 'schedule')),
      schedule_id TEXT,
      scheduled_for INTEGER,
      status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'done', 'failed', 'timed_out', 'cancelled', 'interrupted')),
      exit_code INTEGER,
      timeout_ms INTEGER NOT NULL,
      urgent INTEGER NOT NULL DEFAULT 0,
      expires_at INTEGER,
      output TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      started_at INTEGER,
      finished_at INTEGER
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_tasks_run ON tasks(schedule_id, scheduled_for);
    CREATE INDEX IF NOT EXISTS idx_tasks_status ON tasks(status, created_at);
    ${PUSH_DDL}`)
    // Columns added after the wake tables first shipped.
    addColumns(db, 'wake_events', [['urgent', 'INTEGER NOT NULL DEFAULT 0']])
    addColumns(db, 'wake_schedules', [
      ['command', 'TEXT'],
      ['timeout_ms', 'INTEGER'],
      ['urgent', 'INTEGER NOT NULL DEFAULT 0'],
    ])
    addColumns(db, 'messages', [['wake', 'TEXT']])
    addColumns(db, 'display_sources', [['wake', 'TEXT']])
    addColumns(db, 'sessions', [
      ['approval_mode', "TEXT NOT NULL DEFAULT 'ask'"],
      ['last_wake_at', 'INTEGER'],
      ['run_kind', 'TEXT'],
      ['pi_sync_offset', 'INTEGER NOT NULL DEFAULT 0'],
      ['pi_sync_mtime', 'INTEGER NOT NULL DEFAULT 0'],
      ['pi_leaf_id', 'TEXT'],
    ])
    db.exec(`CREATE INDEX IF NOT EXISTS idx_sessions_pi_file ON sessions(pi_session_file)`)
  })()
}

function addColumns(db: Database, table: string, columns: [string, string][]) {
  const existing = db
    .query<{ name: string }, []>(`PRAGMA table_info(${table})`)
    .all()
    .map((column) => column.name)
  for (const [name, type] of columns) {
    if (!existing.includes(name)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${type}`)
  }
}

export function getSetting(db: Database, key: string) {
  const row = db.query<{ value: string }, [string]>('SELECT value FROM desk_settings WHERE key = ?').get(key)
  return row?.value ?? null
}

export function setSetting(db: Database, key: string, value: string) {
  db.query(
    'INSERT INTO desk_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, value)
}

const TRUST_PAIRED_KEY = 'trust_paired_devices'

/** Personal mode: a paired device counts as the owner, so admin actions skip the terminal code. */
export function trustsPairedDevices(db: Database) {
  return getSetting(db, TRUST_PAIRED_KEY) === '1'
}

export function setTrustPairedDevices(db: Database, on: boolean) {
  setSetting(db, TRUST_PAIRED_KEY, on ? '1' : '0')
}

export function nextDisplayOrder(db: Database, sessionId: string): number {
  const row = db
    .query<{ n: number }, [string, string]>(
      `SELECT COALESCE(MAX(n), 0) + 1 AS n FROM (
    SELECT display_order AS n FROM messages WHERE session_id = ?
    UNION ALL SELECT display_order AS n FROM display_sources WHERE session_id = ?
  )`,
    )
    .get(sessionId, sessionId)
  if (!row) throw new Error('Could not allocate display order')
  return row.n
}
