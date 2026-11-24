import type { Database } from 'bun:sqlite'
import { createId } from '../db/ids.ts'
import type { TaskDTO, TaskStatus } from '../types.ts'

type TaskRow = {
  id: string
  session_id: string
  session_title: string
  command: string
  note: string
  origin: 'agent' | 'schedule'
  schedule_id: string | null
  scheduled_for: number | null
  status: TaskStatus
  exit_code: number | null
  timeout_ms: number
  urgent: number
  expires_at: number | null
  output: string
  created_at: number
  started_at: number | null
  finished_at: number | null
}

export type TaskInput = {
  sessionId: string
  command: string
  note: string
  origin: 'agent' | 'schedule'
  scheduleId?: string | null
  /** With `scheduleId`: which run this is. The same run never makes two tasks. */
  scheduledFor?: number | null
  timeoutMs: number
  urgent?: boolean
  /** The wake event for the result expires then (a scheduled check is replaced by the next one). */
  expiresAt?: number | null
}

/** Internal fields the runner needs that the browser does not. */
export type StoredTask = TaskDTO & { urgent: boolean; expiresAt: number | null; scheduledFor: number | null }

const SELECT = `SELECT t.*, s.title AS session_title FROM tasks t JOIN sessions s ON s.id = t.session_id`

/** Queues a task. Null when this scheduled run already has one. */
export function createTask(db: Database, input: TaskInput, now: number): StoredTask | null {
  const id = createId('task')
  const result = db
    .query(
      `INSERT OR IGNORE INTO tasks (
        id, session_id, command, note, origin, schedule_id, scheduled_for, status, timeout_ms, urgent, expires_at, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?)`,
    )
    .run(
      id,
      input.sessionId,
      input.command,
      input.note,
      input.origin,
      input.scheduleId ?? null,
      input.scheduledFor ?? null,
      input.timeoutMs,
      input.urgent ? 1 : 0,
      input.expiresAt ?? null,
      now,
    )
  return result.changes > 0 ? getTask(db, id) : null
}

export function getTask(db: Database, id: string) {
  const row = db.query<TaskRow, [string]>(`${SELECT} WHERE t.id = ?`).get(id)
  return row ? toTask(row) : null
}

/** Running and queued first, then the newest. */
export function listTasks(db: Database, limit = 30) {
  return db
    .query<TaskRow, [number]>(
      `${SELECT} ORDER BY CASE t.status WHEN 'running' THEN 0 WHEN 'queued' THEN 1 ELSE 2 END, t.created_at DESC, t.rowid DESC LIMIT ?`,
    )
    .all(limit)
    .map(toTask)
}

export function tasksWithStatus(db: Database, status: TaskStatus, sessionId?: string) {
  const rows = sessionId
    ? db
        .query<TaskRow, [string, string]>(`${SELECT} WHERE t.status = ? AND t.session_id = ? ORDER BY t.created_at`)
        .all(status, sessionId)
    : db.query<TaskRow, [string]>(`${SELECT} WHERE t.status = ? ORDER BY t.created_at`).all(status)
  return rows.map(toTask)
}

export function countActiveTasks(db: Database) {
  return (
    db.query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM tasks WHERE status IN ('queued', 'running')`).get()?.n ?? 0
  )
}

export function markTaskStarted(db: Database, id: string, now: number) {
  return (
    db.query(`UPDATE tasks SET status = 'running', started_at = ? WHERE id = ? AND status = 'queued'`).run(now, id)
      .changes > 0
  )
}

/** Records the end of a task once; a task that already ended is left as it was. */
export function finishTask(
  db: Database,
  id: string,
  result: { status: Exclude<TaskStatus, 'queued' | 'running'>; exitCode?: number | null; output?: string },
  now: number,
) {
  const changed = db
    .query(
      `UPDATE tasks SET status = ?, exit_code = ?, output = COALESCE(?, output), finished_at = ?
       WHERE id = ? AND status IN ('queued', 'running')`,
    )
    .run(result.status, result.exitCode ?? null, result.output ?? null, now, id)
  return changed.changes > 0 ? getTask(db, id) : null
}

function toTask(row: TaskRow): StoredTask {
  return {
    id: row.id,
    sessionId: row.session_id,
    sessionTitle: row.session_title,
    command: row.command,
    note: row.note,
    origin: row.origin,
    scheduleId: row.schedule_id,
    status: row.status,
    exitCode: row.exit_code,
    timeoutMs: row.timeout_ms,
    output: row.output,
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
    urgent: row.urgent !== 0,
    expiresAt: row.expires_at,
    scheduledFor: row.scheduled_for,
  }
}
