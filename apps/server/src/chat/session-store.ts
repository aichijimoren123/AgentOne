import { existsSync } from 'node:fs'
import type { Database, SQLQueryBindings } from 'bun:sqlite'
import { isApprovalMode } from '../runtimes/permissions.ts'
import { createId } from '../db/ids.ts'
import { expandHome } from '../projects/folders.ts'
import type {
  ApprovalMode,
  AttachmentDTO,
  MessageBlocked,
  MessageDTO,
  MessageRole,
  MessageStatus,
  QueueDelivery,
  RunKind,
  RuntimeId,
  SessionDTO,
  SessionStatus,
  ToolInput,
  ToolStatus,
  WakeTag,
} from '../types.ts'

/** Chats (sessions), their transcript rows, and where each stands with its pi session file. */

type SessionRow = {
  id: string
  runtime: string | null
  project_id: string
  title: string
  status: SessionStatus
  created_at: number
  updated_at: number
  project_name: string
  project_slug: string
  workspace_path: string
  project_path: string
  worktree_root: string | null
  branch: string | null
  base_ref: string | null
  base_commit: string | null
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
  queued: string | null
  blocked: string | null
}

export type PiIndexedSession = {
  id: string
  pi_session_file: string
  title: string
  updated_at: number
  preview: string | null
  pi_sync_offset: number
  pi_sync_mtime: number
  pi_index_size: number
  pi_index_mtime: number
}

/**
 * `workspace_path` is where the chat works: its worktree when it has one (docs/plan/lody-m2.md §2).
 * Everything that reads a chat's folder — the agent's cwd, approvals, turn files, tasks — follows it.
 */
const SESSION_SELECT = `SELECT s.id, s.runtime, s.project_id, s.title, s.status, s.created_at, s.updated_at,
  p.name AS project_name, p.slug AS project_slug,
  COALESCE(s.worktree_path, p.workspace_path) AS workspace_path, p.workspace_path AS project_path,
  s.worktree_root, s.branch, s.base_ref, s.base_commit,
  s.wake_enabled, s.approval_mode, s.last_wake_at, s.run_kind, s.preview
  FROM sessions s JOIN projects p ON p.id = s.project_id`

export class SessionCursorError extends Error {
  constructor() {
    super('Unknown session cursor.')
    this.name = 'SessionCursorError'
  }
}

export function listSessions(db: Database): SessionDTO[] {
  return (db.query(`${SESSION_SELECT} ORDER BY s.updated_at DESC, s.rowid DESC`).all() as SessionRow[]).map(
    toSessionDTO,
  )
}

/** Keyset-paginated session listing with pre-pagination filters (projectId, search query). */
export function listSessionPage(
  db: Database,
  opts: { limit: number; cursor?: string | null; projectId?: string | null; q?: string | null },
): { sessions: SessionDTO[]; nextCursor: string | null } {
  const where: string[] = []
  const params: SQLQueryBindings[] = []
  if (opts.projectId) {
    where.push('s.project_id = ?')
    params.push(opts.projectId)
  }
  if (opts.q) {
    const pat = `%${opts.q.replace(/[%_\\]/g, '\\$&')}%`
    where.push("(s.title LIKE ? ESCAPE '\\' OR COALESCE(s.preview, '') LIKE ? ESCAPE '\\')")
    params.push(pat, pat)
  }
  if (opts.cursor) {
    const anchor = db
      .query<{ updated_at: number; rowid: number }, [string]>('SELECT updated_at, rowid FROM sessions WHERE id = ?')
      .get(opts.cursor)
    if (!anchor) throw new SessionCursorError()
    where.push('(s.updated_at, s.rowid) < (?, ?)')
    params.push(anchor.updated_at, anchor.rowid)
  }
  const rows = db
    .query(
      `${SESSION_SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY s.updated_at DESC, s.rowid DESC LIMIT ?`,
    )
    .all(...params, opts.limit + 1) as SessionRow[]
  const hasMore = rows.length > opts.limit
  const page = hasMore ? rows.slice(0, opts.limit) : rows
  return { sessions: page.map(toSessionDTO), nextCursor: hasMore ? page[page.length - 1]!.id : null }
}

export function getSession(db: Database, id: string): SessionDTO | null {
  const row = db.query(`${SESSION_SELECT} WHERE s.id = ?`).get(id) as SessionRow | null
  return row ? toSessionDTO(row) : null
}

/** Bulk-loads Pi file index watermarks in one query for fast directory discovery. */
export function listPiIndexedSessions(db: Database): PiIndexedSession[] {
  return db
    .query<PiIndexedSession, []>(
      `SELECT id, pi_session_file, title, updated_at, preview,
              pi_sync_offset, pi_sync_mtime, pi_index_size, pi_index_mtime
       FROM sessions WHERE pi_session_file IS NOT NULL`,
    )
    .all()
}

export function createSession(
  db: Database,
  projectId: string,
  title: string,
  approvalMode: ApprovalMode = 'ask',
  runtime: RuntimeId = 'pi',
): SessionDTO {
  const now = Date.now()
  const id = createId('sess')
  db.query(
    `INSERT INTO sessions (id, project_id, title, status, approval_mode, runtime, created_at, updated_at) VALUES (?, ?, ?, 'settled', ?, ?, ?, ?)`,
  ).run(id, projectId, title, approvalMode, runtime, now, now)
  const session = getSession(db, id)
  if (!session) throw new Error('Session insert did not persist.')
  return session
}

/** A chat's worktree as stored: what creating, removing and restoring it need. */
export type StoredWorktree = {
  root: string
  path: string
  branch: string
  baseRef: string | null
  baseCommit: string
}

type WorktreeRow = {
  worktree_root: string | null
  worktree_path: string | null
  branch: string | null
  base_ref: string | null
  base_commit: string | null
}

function toWorktree(row: WorktreeRow | null): StoredWorktree | null {
  if (!row?.worktree_root || !row.worktree_path || !row.branch || !row.base_commit) return null
  return {
    root: row.worktree_root,
    path: row.worktree_path,
    branch: row.branch,
    baseRef: row.base_ref,
    baseCommit: row.base_commit,
  }
}

export function getSessionWorktree(db: Database, id: string): StoredWorktree | null {
  return toWorktree(
    db
      .query<WorktreeRow, [string]>(
        'SELECT worktree_root, worktree_path, branch, base_ref, base_commit FROM sessions WHERE id = ?',
      )
      .get(id),
  )
}

/** Gives a chat its worktree (or takes it away with `null`). */
export function setSessionWorktree(db: Database, id: string, worktree: StoredWorktree | null) {
  db.query(
    'UPDATE sessions SET worktree_root = ?, worktree_path = ?, branch = ?, base_ref = ?, base_commit = ? WHERE id = ?',
  ).run(
    worktree?.root ?? null,
    worktree?.path ?? null,
    worktree?.branch ?? null,
    worktree?.baseRef ?? null,
    worktree?.baseCommit ?? null,
    id,
  )
  return getSession(db, id)
}

/** Other chats in the same worktree: a pi CLI chat started inside it shares it (§3.4). */
export function otherSessionsOnWorktree(db: Database, root: string, exceptId: string): string[] {
  return db
    .query<{ id: string }, [string, string]>('SELECT id FROM sessions WHERE worktree_root = ? AND id != ?')
    .all(root, exceptId)
    .map((row) => row.id)
}

/** Every chat with a worktree, oldest first, with where it is: the worktree manager groups them by `root`. */
export function listWorktreeSessions(db: Database): { id: string; root: string }[] {
  return db
    .query<{ id: string; root: string }, []>(
      'SELECT id, worktree_root AS root FROM sessions WHERE worktree_root IS NOT NULL ORDER BY created_at ASC',
    )
    .all()
}

/** The chat that works in `path`, for a pi CLI chat whose cwd is a worktree. */
export function findSessionByWorktreePath(db: Database, path: string): { id: string; projectId: string } | null {
  const row = db
    .query<{ id: string; project_id: string }, [string]>(
      'SELECT id, project_id FROM sessions WHERE worktree_path = ? ORDER BY created_at ASC LIMIT 1',
    )
    .get(path)
  return row ? { id: row.id, projectId: row.project_id } : null
}

export function createSessionWithFile(
  db: Database,
  input: {
    projectId: string
    title: string
    piSessionFile: string
    createdAt: number
    updatedAt: number
    preview?: string | null
    indexSize?: number
    indexMtime?: number
  },
): SessionDTO {
  const id = createId('sess')
  db.query(
    `INSERT INTO sessions (id, project_id, title, status, pi_session_file, created_at, updated_at, preview, pi_index_size, pi_index_mtime)
     VALUES (?, ?, ?, 'settled', ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.projectId,
    input.title,
    input.piSessionFile,
    input.createdAt,
    input.updatedAt,
    clipPreview(input.preview ?? null),
    input.indexSize ?? 0,
    input.indexMtime ?? 0,
  )
  const session = getSession(db, id)
  if (!session) throw new Error('Session insert did not persist.')
  return session
}

export function renameSession(db: Database, id: string, title: string): SessionDTO | null {
  db.query('UPDATE sessions SET title = ?, updated_at = ? WHERE id = ?').run(title, Date.now(), id)
  return getSession(db, id)
}

/** Updates metadata discovered from a Pi file without clobbering recency with `Date.now()`. */
export function setPiIndexState(
  db: Database,
  id: string,
  state: { size: number; mtime: number; title?: string; updatedAt?: number; preview?: string | null },
) {
  const sets = ['pi_index_size = ?', 'pi_index_mtime = ?']
  const params: SQLQueryBindings[] = [state.size, state.mtime]
  if (state.title !== undefined) {
    sets.push('title = ?')
    params.push(state.title)
  }
  if (state.updatedAt !== undefined) {
    sets.push('updated_at = ?')
    params.push(state.updatedAt)
  }
  if (state.preview !== undefined) {
    sets.push('preview = ?')
    params.push(clipPreview(state.preview))
  }
  db.query(`UPDATE sessions SET ${sets.join(', ')} WHERE id = ?`).run(...params, id)
}

export function setSessionPreview(db: Database, id: string, text: string | null) {
  const clipped = clipPreview(text)
  if (clipped !== null) db.query('UPDATE sessions SET preview = ? WHERE id = ?').run(clipped, id)
}

export function refreshSessionPreview(db: Database, id: string) {
  const row = db
    .query<{ content: string }, [string]>(
      `SELECT substr(content, 1, 240) AS content FROM messages
       WHERE session_id = ? AND role IN ('user', 'assistant') AND content != ''
       ORDER BY display_order DESC, item_order DESC, rowid DESC LIMIT 1`,
    )
    .get(id)
  db.query('UPDATE sessions SET preview = ? WHERE id = ?').run(clipPreview(row?.content ?? null), id)
}

export function setSessionWake(db: Database, id: string, enabled: boolean) {
  db.query('UPDATE sessions SET wake_enabled = ? WHERE id = ?').run(enabled ? 1 : 0, id)
  return getSession(db, id)
}

export function setSessionApprovalMode(db: Database, id: string, mode: ApprovalMode) {
  db.query('UPDATE sessions SET approval_mode = ? WHERE id = ?').run(mode, id)
  return getSession(db, id)
}

export function deleteSession(
  db: Database,
  id: string,
): { piSessionFile: string | null; attachments: AttachmentDTO[] } | null {
  const row = db
    .query<{ pi_session_file: string | null }, [string]>('SELECT pi_session_file FROM sessions WHERE id = ?')
    .get(id)
  if (!row) return null
  const attachments = db
    .query<{ attachments: string }, [string]>(
      'SELECT attachments FROM messages WHERE session_id = ? AND attachments IS NOT NULL',
    )
    .all(id)
    .flatMap((r) => parseAttachments(r.attachments))
  db.transaction(() => {
    for (const table of [
      'display_sources',
      'wake_events',
      'wake_schedules',
      'webhooks',
      'tasks',
      'messages',
      'turn_changes',
      'session_pull_requests',
    ]) {
      db.query(`DELETE FROM ${table} WHERE session_id = ?`).run(id)
    }
    db.query('DELETE FROM sessions WHERE id = ?').run(id)
  })()
  return { piSessionFile: row.pi_session_file, attachments }
}

export function setSessionStatus(
  db: Database,
  id: string,
  status: SessionStatus,
  title?: string,
  kind: RunKind = 'turn',
) {
  const now = Date.now()
  const runKind = status === 'working' ? kind : null
  if (title)
    db.query('UPDATE sessions SET status = ?, run_kind = ?, title = ?, updated_at = ? WHERE id = ?').run(
      status,
      runKind,
      title,
      now,
      id,
    )
  else
    db.query('UPDATE sessions SET status = ?, run_kind = ?, updated_at = ? WHERE id = ?').run(status, runKind, now, id)
  return getSession(db, id)
}

export function markSessionWoke(db: Database, id: string, at: number) {
  db.query('UPDATE sessions SET last_wake_at = ? WHERE id = ?').run(at, id)
  return getSession(db, id)
}

export function listMessages(db: Database, sessionId: string): MessageDTO[] {
  return db
    .query<MessageRow, [string]>(
      'SELECT * FROM messages WHERE session_id = ? ORDER BY display_order ASC, item_order ASC, rowid ASC',
    )
    .all(sessionId)
    .map(toMessageDTO)
}

export function listSourceMessages(db: Database, sourceId: string): MessageDTO[] {
  return db
    .query<MessageRow, [string]>('SELECT * FROM messages WHERE source_id = ? ORDER BY item_order ASC, rowid ASC')
    .all(sourceId)
    .map(toMessageDTO)
}

export function getMessage(db: Database, id: string): MessageDTO | null {
  const row = db.query<MessageRow, [string]>('SELECT * FROM messages WHERE id = ?').get(id)
  return row ? toMessageDTO(row) : null
}

/** The newest message id, for a live stream to name its cursor without sending bodies. */
export function newestMessageId(db: Database, sessionId: string): string | null {
  const row = db
    .query<{ id: string }, [string]>(
      `SELECT id FROM messages WHERE session_id = ?
       ORDER BY display_order DESC, item_order DESC, rowid DESC LIMIT 1`,
    )
    .get(sessionId)
  return row?.id ?? null
}

export function findWakeReply(db: Database, sessionId: string, batchId: string): MessageDTO | null {
  for (const row of db
    .query<MessageRow, [string]>(
      "SELECT * FROM messages WHERE session_id = ? AND role = 'assistant' AND wake IS NOT NULL AND content != '' ORDER BY display_order ASC, item_order ASC, rowid ASC",
    )
    .all(sessionId)) {
    const dto = toMessageDTO(row)
    if (dto.wake?.batchId === batchId && dto.content.trim()) return dto
  }
  return null
}

export function listRecentTranscript(db: Database, sessionId: string, limit: number, maxChars: number) {
  return db
    .query<{ role: MessageRole; content: string }, [number, string, number]>(
      `SELECT role, substr(content, 1, ?) AS content FROM messages
       WHERE session_id = ? AND role != 'tool' AND trim(content) != ''
       ORDER BY display_order DESC, item_order DESC, rowid DESC LIMIT ?`,
    )
    .all(maxChars, sessionId, limit)
    .reverse()
}

export function listToolRowIdsByCallKeys(db: Database, sessionId: string, callIds: string[]): Map<string, string> {
  const map = new Map<string, string>()
  if (callIds.length === 0) return map
  const keys = callIds.map((id) => `call:${id}`)
  const rows = db
    .query<{ id: string; item_key: string }, SQLQueryBindings[]>(
      `SELECT id, item_key FROM messages WHERE session_id = ? AND role = 'tool' AND item_key IN (${keys.map(() => '?').join(',')})`,
    )
    .all(sessionId, ...keys)
  for (const row of rows) map.set(row.item_key.slice(5), row.id)
  return map
}

export function getMaxDisplayOrder(db: Database, sessionId: string, excludeId?: string): number {
  const sql = excludeId
    ? 'SELECT COALESCE(MAX(display_order), 0) AS n FROM messages WHERE session_id = ? AND id != ?'
    : 'SELECT COALESCE(MAX(display_order), 0) AS n FROM messages WHERE session_id = ?'
  return (
    (excludeId
      ? db.query<{ n: number }, [string, string]>(sql).get(sessionId, excludeId)
      : db.query<{ n: number }, [string]>(sql).get(sessionId)
    )?.n ?? 0
  )
}

export type InsertMessageInput = {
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
  wake?: WakeTag | null
  queued?: QueueDelivery | 'dropped'
  skipPreview?: boolean
}

export function insertMessage(db: Database, input: InsertMessageInput): MessageDTO {
  const id = input.id ?? createId('msg')
  const createdAt = input.createdAt ?? nextMessageTime()
  const content = input.content ?? ''
  const group = input.order?.group ?? nextDisplayOrder(db, input.sessionId)
  const position = input.order?.position ?? 0
  const attachments = input.attachments ?? []
  const toolInput = input.toolInput ?? null
  db.query(
    `INSERT INTO messages (id, session_id, role, content, tool_name, tool_input, tool_status, attachments, status, created_at,
      display_order, item_order, source_id, source_entry_id, item_key, wake, queued) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    input.sessionId,
    input.role,
    content,
    input.toolName ?? null,
    toolInput ? JSON.stringify(toolInput) : null,
    input.toolStatus ?? null,
    attachments.length ? JSON.stringify(attachments) : null,
    input.status,
    createdAt,
    group,
    position,
    input.projection?.sourceId ?? null,
    input.projection?.sourceEntryId ?? null,
    input.projection?.key ?? null,
    input.wake ? JSON.stringify(input.wake) : null,
    input.queued ?? null,
  )
  // A queued message has not been said yet: the sidebar keeps showing what came before it.
  const skipPreview = input.skipPreview || input.queued === 'steer' || input.queued === 'followUp'
  if (!skipPreview && (input.role === 'user' || input.role === 'assistant'))
    setSessionPreview(db, input.sessionId, content)
  return {
    id,
    sessionId: input.sessionId,
    role: input.role,
    content,
    attachments,
    toolName: input.toolName ?? null,
    toolInput,
    toolStatus: input.toolStatus ?? null,
    status: input.status,
    createdAt,
    order: { group, position },
    ...(input.wake ? { wake: input.wake } : {}),
    ...(input.queued ? { queued: input.queued } : {}),
    ...(input.projection ? { projection: input.projection } : {}),
  }
}

let lastMessageTime = 0
function nextMessageTime() {
  lastMessageTime = Math.max(Date.now(), lastMessageTime + 1)
  return lastMessageTime
}

export function updateToolMessage(
  db: Database,
  id: string,
  toolStatus: ToolStatus,
  content?: string,
  toolInput?: Record<string, unknown> | null,
): MessageDTO | null {
  const status: MessageStatus =
    toolStatus === 'pending' ? 'pending' : toolStatus === 'running' ? 'streaming' : 'complete'
  if (toolInput !== undefined) {
    const serialized = toolInput === null ? null : JSON.stringify(toolInput)
    if (content === undefined)
      db.query('UPDATE messages SET tool_status = ?, status = ?, tool_input = ? WHERE id = ?').run(
        toolStatus,
        status,
        serialized,
        id,
      )
    else
      db.query('UPDATE messages SET tool_status = ?, status = ?, content = ?, tool_input = ? WHERE id = ?').run(
        toolStatus,
        status,
        content,
        serialized,
        id,
      )
  } else if (content === undefined)
    db.query('UPDATE messages SET tool_status = ?, status = ? WHERE id = ?').run(toolStatus, status, id)
  else
    db.query('UPDATE messages SET tool_status = ?, status = ?, content = ? WHERE id = ?').run(
      toolStatus,
      status,
      content,
      id,
    )
  return getMessage(db, id)
}

export function getSessionRuntime(db: Database, id: string): RuntimeId | null {
  const row = db.query<{ runtime: string }, [string]>('SELECT runtime FROM sessions WHERE id = ?').get(id)
  return row ? (row.runtime === 'codex' ? 'codex' : 'pi') : null
}

/** What the chat is called on its agent's side: a Codex thread id. pi chats keep a file instead. */
export const getRuntimeRef = (db: Database, id: string) =>
  db.query<{ runtime_ref: string | null }, [string]>('SELECT runtime_ref FROM sessions WHERE id = ?').get(id)
    ?.runtime_ref ?? null
export const setRuntimeRef = (db: Database, id: string, ref: string | null) => {
  db.query('UPDATE sessions SET runtime_ref = ? WHERE id = ?').run(ref, id)
}

/** Writes an assistant row's text as it grows. */
export function updateAssistantMessage(db: Database, id: string, content: string, status: MessageStatus) {
  db.query("UPDATE messages SET content = ?, status = ? WHERE id = ? AND role = 'assistant'").run(content, status, id)
  const message = getMessage(db, id)
  if (message && status === 'complete') setSessionPreview(db, message.sessionId, content)
  return message
}

export const setPiSessionFile = (db: Database, id: string, file: string) => {
  db.query('UPDATE sessions SET pi_session_file = ? WHERE id = ?').run(file, id)
}
export const setSessionModel = (db: Database, id: string, model: string) => {
  db.query('UPDATE sessions SET last_model = ? WHERE id = ?').run(model, id)
}
export const getSessionModel = (db: Database, id: string) =>
  db.query<{ last_model: string | null }, [string]>('SELECT last_model FROM sessions WHERE id = ?').get(id)
    ?.last_model ?? null
export const getPiSessionFile = (db: Database, id: string) =>
  db.query<{ pi_session_file: string | null }, [string]>('SELECT pi_session_file FROM sessions WHERE id = ?').get(id)
    ?.pi_session_file ?? null

export type PiSyncState = { file: string | null; offset: number; mtime: number; leafId: string | null }

export function getPiSyncState(db: Database, sessionId: string): PiSyncState | null {
  const row = db
    .query<
      { pi_session_file: string | null; pi_sync_offset: number; pi_sync_mtime: number; pi_leaf_id: string | null },
      [string]
    >('SELECT pi_session_file, pi_sync_offset, pi_sync_mtime, pi_leaf_id FROM sessions WHERE id = ?')
    .get(sessionId)
  return row
    ? {
        file: row.pi_session_file,
        offset: row.pi_sync_offset ?? 0,
        mtime: row.pi_sync_mtime ?? 0,
        leafId: row.pi_leaf_id ?? null,
      }
    : null
}

export function setPiSyncState(
  db: Database,
  sessionId: string,
  state: { offset: number; mtime: number; leafId: string | null },
) {
  db.query(
    'UPDATE sessions SET pi_sync_offset = ?, pi_sync_mtime = ?, pi_leaf_id = ?, pi_index_size = ?, pi_index_mtime = ? WHERE id = ?',
  ).run(state.offset, state.mtime, state.leafId, state.offset, state.mtime, sessionId)
}

export function moveMessageToEnd(db: Database, id: string, status: MessageStatus) {
  const message = getMessage(db, id)
  if (!message) return null
  // Delivered: it is an ordinary message from now on, shown where it was said.
  db.query('UPDATE messages SET display_order = ?, status = ?, queued = NULL WHERE id = ?').run(
    nextDisplayOrder(db, message.sessionId),
    status,
    id,
  )
  if (message.role === 'user' || message.role === 'assistant') setSessionPreview(db, message.sessionId, message.content)
  return getMessage(db, id)
}

/** Changes how a queued message will be delivered, while it still waits (a follow-up sent now). */
/** Changes how a queued message will be delivered, while it still waits (a follow-up sent now). */
export function setMessageQueued(db: Database, id: string, queued: QueueDelivery) {
  db.query(`UPDATE messages SET queued = ? WHERE id = ? AND queued IN ('steer', 'followUp')`).run(queued, id)
  return getMessage(db, id)
}

export function setMessageBlocked(db: Database, id: string, blocked: MessageBlocked) {
  db.query('UPDATE messages SET status = ?, queued = NULL, blocked = ? WHERE id = ?').run(
    'complete',
    JSON.stringify(blocked),
    id,
  )
  return getMessage(db, id)
}

/** Takes a row away: a queued message its sender withdrew, or one a stop left unsent. */
export function deleteMessage(db: Database, id: string) {
  const message = getMessage(db, id)
  if (!message) return null
  db.query('DELETE FROM messages WHERE id = ?').run(id)
  return message
}

/** The user messages that have not been delivered into a turn yet, oldest first. */
export function listQueuedMessages(db: Database, sessionId: string): MessageDTO[] {
  return db
    .query<MessageRow, [string]>(
      `SELECT * FROM messages WHERE session_id = ? AND queued IN ('steer', 'followUp')
       ORDER BY display_order ASC, item_order ASC, rowid ASC`,
    )
    .all(sessionId)
    .map(toMessageDTO)
}

export function nextDisplayOrder(db: Database, sessionId: string): number {
  const row = db
    .query<{ n: number }, [string, string]>(
      `SELECT MAX(COALESCE((SELECT MAX(display_order) FROM messages WHERE session_id = ?), 0),
                  COALESCE((SELECT MAX(display_order) FROM display_sources WHERE session_id = ?), 0)) + 1 AS n`,
    )
    .get(sessionId, sessionId)
  if (!row) throw new Error('Could not allocate display order')
  return row.n
}

export function clipPreview(value: string | null): string | null {
  if (!value) return null
  const flat = value.replace(/\s+/g, ' ').trim()
  return !flat ? null : flat.length <= 160 ? flat : `${flat.slice(0, 157)}…`
}

function toSessionDTO(row: SessionRow): SessionDTO {
  return {
    id: row.id,
    runtime: row.runtime === 'codex' ? 'codex' : 'pi',
    projectId: row.project_id,
    projectName: row.project_name,
    projectSlug: row.project_slug,
    workspacePath: row.workspace_path,
    projectPath: row.project_path,
    worktree:
      row.branch && row.base_commit
        ? {
            branch: row.branch,
            baseRef: row.base_ref,
            baseCommit: row.base_commit,
            missing: !existsSync(expandHome(row.workspace_path)),
          }
        : null,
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

export function toMessageDTO(row: MessageRow): MessageDTO {
  const parsedInput = row.tool_input ? parseJson<unknown>(row.tool_input) : null
  const toolInput =
    parsedInput && typeof parsedInput === 'object' && !Array.isArray(parsedInput) ? (parsedInput as ToolInput) : null
  const wake = row.wake ? parseJson<WakeTag>(row.wake) : null
  const blocked = row.blocked ? parseJson<MessageBlocked>(row.blocked) : null
  return {
    id: row.id,
    sessionId: row.session_id,
    role: row.role,
    content: row.content,
    attachments: row.attachments ? parseAttachments(row.attachments) : [],
    toolName: row.tool_name,
    toolInput,
    toolStatus: row.tool_status,
    status: row.status,
    ...(blocked ? { blocked } : {}),
    createdAt: row.created_at,
    order: { group: row.display_order, position: row.item_order },
    ...(wake && typeof wake.batchId === 'string' && typeof wake.summary === 'string' ? { wake } : {}),
    ...(row.queued === 'steer' || row.queued === 'followUp' || row.queued === 'dropped' ? { queued: row.queued } : {}),
    ...(row.source_id && row.item_key
      ? { projection: { sourceId: row.source_id, sourceEntryId: row.source_entry_id, key: row.item_key } }
      : {}),
  }
}

function parseAttachments(raw: string): AttachmentDTO[] {
  const parsed = parseJson<unknown>(raw)
  if (!Array.isArray(parsed)) return []
  return (parsed as Partial<AttachmentDTO>[]).map((i) => ({
    id: String(i.id),
    mimeType: String(i.mimeType),
    name: i.name ?? null,
    size: i.size ?? 0,
    ...(typeof i.path === 'string' ? { path: i.path } : {}),
  }))
}

function parseJson<T>(raw: string): T | null {
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}
