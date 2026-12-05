import type { Database } from 'bun:sqlite'
import { isApprovalMode } from '../agent/permissions.ts'
import { createId } from '../db/ids.ts'
import type {
  ApprovalMode,
  AttachmentDTO,
  MessageDTO,
  MessageRole,
  MessageStatus,
  RunKind,
  WakeTag,
  SessionDTO,
  SessionStatus,
  ToolInput,
  ToolStatus,
} from '../types.ts'

/** Chats (sessions), their transcript rows, and where each stands with its pi session file. */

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
  preview: string | null
}

export type MessageRow = {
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
    s.run_kind,
    (
      SELECT substr(m.content, 1, 240)
      FROM messages m
      WHERE m.session_id = s.id
        AND m.role IN ('user', 'assistant')
        AND m.content != ''
      ORDER BY m.display_order DESC, m.item_order DESC, m.rowid DESC
      LIMIT 1
    ) AS preview
  FROM sessions s
  JOIN projects p ON p.id = s.project_id
`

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
    preview: clipPreview(row.preview),
  }
}

/** One line for the sidebar. The query only reads the start of the text. */
function clipPreview(value: string | null): string | null {
  if (!value) return null
  const flat = value.replace(/\s+/g, ' ').trim()
  if (!flat) return null
  return flat.length <= 160 ? flat : `${flat.slice(0, 157)}…`
}

export function toMessageDTO(row: MessageRow): MessageDTO {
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
