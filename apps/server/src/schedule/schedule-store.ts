import type { Database } from 'bun:sqlite'
import { createId } from '../db/ids.ts'
import { getSession } from '../chat/session-store.ts'
import { describeSchedule, nextRun, parseStoredSpec, repeats, type ScheduleSpec } from './schedule.ts'
import { createTask, type StoredTask } from '../tasks/task-store.ts'
import type { ScheduleDTO, WakeEventDTO } from '../types.ts'
import { enqueueWake, getWakePolicy } from '../wake/wake-store.ts'
import { formatZoned } from './zoned-time.ts'

/** A scheduled check that sets no timeout gets this long. */
export const DEFAULT_CHECK_TIMEOUT_MS = 5 * 60_000

/** Enough for real reminders; a runaway agent cannot fill the desk with timers. */
export const MAX_SCHEDULES_PER_CHAT = 20
export const MAX_SCHEDULES = 100

type ScheduleRow = {
  id: string
  session_id: string
  session_title: string
  note: string
  spec: string
  enabled: number
  next_run_at: number | null
  last_run_at: number | null
  run_count: number
  created_by: 'user' | 'model'
  created_at: number
  command: string | null
  timeout_ms: number | null
  urgent: number
}

const SELECT = `SELECT w.*, s.title AS session_title FROM wake_schedules w JOIN sessions s ON s.id = w.session_id`

/** Stores a schedule, or says why not (limits). The first run is computed from `now`. */
export function createSchedule(
  db: Database,
  input: {
    sessionId: string
    note: string
    spec: ScheduleSpec
    createdBy: 'user' | 'model'
    command?: string | null
    timeoutMs?: number | null
    urgent?: boolean
  },
  now: number,
): ScheduleDTO | string {
  return db.transaction((): ScheduleDTO | string => {
    const count = (sql: string, ...args: string[]) => db.query<{ n: number }, string[]>(sql).get(...args)?.n ?? 0
    if (
      count('SELECT COUNT(*) AS n FROM wake_schedules WHERE session_id = ? AND enabled = 1', input.sessionId) >=
      MAX_SCHEDULES_PER_CHAT
    ) {
      return `This chat already has ${MAX_SCHEDULES_PER_CHAT} active schedules. Cancel one first.`
    }
    if (count('SELECT COUNT(*) AS n FROM wake_schedules WHERE enabled = 1') >= MAX_SCHEDULES) {
      return `The desk already has ${MAX_SCHEDULES} active schedules. Cancel one first.`
    }
    const first = nextRun(input.spec, now)
    if (first === null) return 'That schedule would never fire.'
    const id = createId('sched')
    db.query(
      `INSERT INTO wake_schedules (id, session_id, note, spec, enabled, next_run_at, created_by, created_at, command, timeout_ms, urgent)
       VALUES (?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
    ).run(
      id,
      input.sessionId,
      input.note,
      JSON.stringify(input.spec),
      first,
      input.createdBy,
      now,
      input.command ?? null,
      input.command ? (input.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS) : null,
      input.urgent ? 1 : 0,
    )
    return getSchedule(db, id) as ScheduleDTO
  })()
}

export function getSchedule(db: Database, id: string) {
  const row = db.query<ScheduleRow, [string]>(`${SELECT} WHERE w.id = ?`).get(id)
  return row ? toScheduleDTO(row) : null
}

/** Soonest first; paused and finished ones last. All chats when `sessionId` is omitted. */
export function listSchedules(db: Database, sessionId?: string) {
  const order = 'ORDER BY w.next_run_at IS NULL, w.next_run_at ASC, w.created_at ASC'
  const rows = sessionId
    ? db.query<ScheduleRow, [string]>(`${SELECT} WHERE w.session_id = ? ${order}`).all(sessionId)
    : db.query<ScheduleRow, []>(`${SELECT} ${order}`).all()
  return rows.map(toScheduleDTO)
}

/**
 * Pauses or resumes. Resuming picks the next run from now, so a paused schedule does not fire for
 * the time it was off. A one-off whose time has passed cannot resume.
 */
export function setScheduleEnabled(
  db: Database,
  id: string,
  enabled: boolean,
  now: number,
): ScheduleDTO | string | null {
  const schedule = getSchedule(db, id)
  if (!schedule) return null
  if (!enabled) {
    db.query('UPDATE wake_schedules SET enabled = 0, next_run_at = NULL WHERE id = ?').run(id)
    return getSchedule(db, id)
  }
  const next = nextRun(schedule.spec, now)
  if (next === null) return 'Its time has passed. Create a new one instead.'
  db.query('UPDATE wake_schedules SET enabled = 1, next_run_at = ? WHERE id = ?').run(next, id)
  return getSchedule(db, id)
}

export function deleteSchedule(db: Database, id: string) {
  return db.query('DELETE FROM wake_schedules WHERE id = ?').run(id).changes > 0
}

export function dueSchedules(db: Database, now: number) {
  return db
    .query<ScheduleRow, [number]>(`${SELECT} WHERE w.enabled = 1 AND w.next_run_at <= ? ORDER BY w.next_run_at ASC`)
    .all(now)
    .map(toScheduleDTO)
}

export function nextScheduleTime(db: Database) {
  return (
    db.query<{ at: number | null }, []>('SELECT MIN(next_run_at) AS at FROM wake_schedules WHERE enabled = 1').get()
      ?.at ?? null
  )
}

export type FireResult = {
  /** Something new was queued (not a repeat of a run already handled). */
  created: boolean
  /** A reminder: the wake event. */
  event?: WakeEventDTO
  /** A check: the task that will produce the event when it ends. */
  task?: StoredTask
}

/**
 * Turns one due run into a wake event (or, for a check, a queued task whose result becomes the
 * event) and moves the schedule on, in one transaction: a crash never fires a run twice or loses it.
 * Missed runs (server off) collapse into this one. `manual` fires an active schedule now without
 * moving it. Null when nothing was due.
 */
export function fireSchedule(db: Database, id: string, now: number, manual = false): FireResult | null {
  return db.transaction((): FireResult | null => {
    const schedule = getSchedule(db, id)
    if (!schedule) return null
    if (!schedule.enabled) {
      // Paused, finished, or unreadable: make sure it is off so it is never due again.
      if (!manual) db.query('UPDATE wake_schedules SET enabled = 0, next_run_at = NULL WHERE id = ?').run(id)
      return null
    }
    const scheduledFor = manual ? now : schedule.nextRunAt
    if (scheduledFor === null || (!manual && scheduledFor > now)) return null
    const following = manual ? schedule.nextRunAt : nextRun(schedule.spec, now)
    // A repeating run that waits (quiet hours, limits) is replaced by the next one, not stacked.
    const expiresAt = repeats(schedule.spec) ? following : null

    let result: FireResult
    if (schedule.command) {
      // A check runs a command on the machine. With background updates off for this chat there is
      // nobody to tell, so it does not run at all.
      const policy = getWakePolicy(db)
      const session = getSession(db, schedule.sessionId)
      if (!policy.enabled || !session?.wakeEnabled) {
        result = { created: false }
      } else {
        const task = createTask(
          db,
          {
            sessionId: schedule.sessionId,
            command: schedule.command,
            note: schedule.note,
            origin: 'schedule',
            scheduleId: schedule.id,
            scheduledFor,
            timeoutMs: schedule.timeoutMs ?? DEFAULT_CHECK_TIMEOUT_MS,
            urgent: schedule.urgent,
            expiresAt,
          },
          now,
        )
        result = { created: task !== null, task: task ?? undefined }
      }
    } else {
      const timeZone = schedule.spec.kind === 'interval' ? null : schedule.spec.timeZone
      const lateMinutes = Math.floor((now - scheduledFor) / 60_000)
      const { event, created } = enqueueWake(
        db,
        {
          sessionId: schedule.sessionId,
          source: 'schedule',
          summary: schedule.note,
          payload: {
            scheduleId: schedule.id,
            schedule: schedule.description,
            scheduledFor: timeZone
              ? `${formatZoned(scheduledFor, timeZone)} (${timeZone})`
              : new Date(scheduledFor).toISOString(),
            ...(lateMinutes >= 5 ? { lateMinutes } : {}),
            ...(manual ? { runNow: true } : {}),
            setUpBy: schedule.createdBy === 'model' ? 'the assistant, when the user asked' : 'the user',
          },
          dedupeKey: `schedule:${schedule.id}:${manual ? `now:${now}` : scheduledFor}`,
          occurredAt: scheduledFor,
          expiresAt,
          urgent: schedule.urgent,
        },
        now,
      )
      result = { created, event }
    }
    if (!manual) {
      db.query(
        `UPDATE wake_schedules SET last_run_at = ?, run_count = run_count + 1, next_run_at = ?, enabled = ? WHERE id = ?`,
      ).run(now, following, following === null ? 0 : 1, id)
    } else {
      db.query('UPDATE wake_schedules SET last_run_at = ?, run_count = run_count + 1 WHERE id = ?').run(now, id)
    }
    return result
  })()
}

function toScheduleDTO(row: ScheduleRow): ScheduleDTO {
  // A spec this version cannot read stays listed (so it can be deleted) but is off and never fires.
  const parsed = parseStoredSpec(row.spec)
  const spec = parsed ?? { kind: 'once', at: 0, timeZone: 'UTC' }
  return {
    id: row.id,
    sessionId: row.session_id,
    sessionTitle: row.session_title,
    note: row.note,
    spec,
    description: parsed ? describeSchedule(spec) : 'Unreadable schedule',
    enabled: row.enabled !== 0 && parsed !== null,
    nextRunAt: parsed ? row.next_run_at : null,
    lastRunAt: row.last_run_at,
    runCount: row.run_count,
    createdBy: row.created_by,
    createdAt: row.created_at,
    command: row.command,
    urgent: row.urgent !== 0,
    timeoutMs: row.timeout_ms,
  }
}
