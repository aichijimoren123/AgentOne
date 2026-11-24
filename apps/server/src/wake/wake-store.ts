import type { Database } from 'bun:sqlite'
import { createId } from '../db/ids.ts'
import { getSetting, setSetting } from '../db/database.ts'
import { storedWakePolicy, type WakeHold, type WakePolicy } from './wake-policy.ts'
import type { WakeActivityDTO, WakeEventDTO, WakeSource, WakeStatus } from '../types.ts'

const POLICY_KEY = 'wake.policy'

/** A judge failure (network, provider error) is retried this many times in total. */
export const MAX_WAKE_ATTEMPTS = 3
const RETRY_BASE_MS = 30_000

type WakeRow = {
  id: string
  session_id: string
  source: WakeSource
  dedupe_key: string
  summary: string
  payload: string | null
  occurred_at: number
  available_at: number
  expires_at: number | null
  status: WakeStatus
  attempts: number
  batch_id: string | null
  hold: WakeHold | null
  reason: string | null
  error: string | null
  urgent: number
  created_at: number
  finished_at: number | null
}

export type WakeInput = {
  sessionId: string
  source: WakeSource
  summary: string
  payload?: unknown
  /** Same key in the same chat is one event, however often it is delivered. Random when omitted. */
  dedupeKey?: string
  occurredAt?: number
  availableAt?: number
  expiresAt?: number | null
  /** Goes out during quiet hours. Only set from the user's own configuration, never from event data. */
  urgent?: boolean
}

export type WakeBatch = { batchId: string; sessionId: string; events: WakeEventDTO[] }

/** Stores an event unless the same chat already has one with this dedupe key. */
export function enqueueWake(db: Database, input: WakeInput, now: number): { event: WakeEventDTO; created: boolean } {
  const dedupeKey = input.dedupeKey ?? createId('wake-key')
  const id = createId('wake')
  const result = db
    .query(
      `INSERT OR IGNORE INTO wake_events (
        id, session_id, source, dedupe_key, summary, payload, occurred_at, available_at, expires_at,
        status, attempts, urgent, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', 0, ?, ?)`,
    )
    .run(
      id,
      input.sessionId,
      input.source,
      dedupeKey,
      input.summary,
      input.payload === undefined ? null : JSON.stringify(input.payload),
      input.occurredAt ?? now,
      input.availableAt ?? now,
      input.expiresAt ?? null,
      input.urgent ? 1 : 0,
      now,
    )
  const row = db
    .query<WakeRow, [string, string]>('SELECT * FROM wake_events WHERE session_id = ? AND dedupe_key = ?')
    .get(input.sessionId, dedupeKey)
  if (!row) throw new Error('Wake insert did not persist.')
  return { event: toWakeDTO(row), created: result.changes > 0 }
}

export function getWake(db: Database, id: string) {
  const row = db.query<WakeRow, [string]>('SELECT * FROM wake_events WHERE id = ?').get(id)
  return row ? toWakeDTO(row) : null
}

/** Newest first across every chat, for the activity list. */
export function listActivity(db: Database, limit = 50): WakeActivityDTO[] {
  return (
    db
      .query<WakeRow & { session_title: string }, [number]>(
        `SELECT w.*, s.title AS session_title FROM wake_events w JOIN sessions s ON s.id = w.session_id
       ORDER BY w.created_at DESC, w.rowid DESC LIMIT ?`,
      )
      .all(limit)
      // The list does not show event data, and webhook bodies can be large; the per-chat audit has it.
      .map((row) => ({ ...toWakeDTO(row), payload: null, sessionTitle: row.session_title }))
  )
}

/** Newest first, for the audit trail. */
export function listWakes(db: Database, sessionId: string, limit = 50) {
  return db
    .query<WakeRow, [string, number]>(
      'SELECT * FROM wake_events WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?',
    )
    .all(sessionId, limit)
    .map(toWakeDTO)
}

/**
 * Takes every due pending event of one chat as one batch. Events past their expiry are closed instead.
 * Only pending rows move, so two callers can never claim the same event.
 */
export function claimWakes(db: Database, sessionId: string, now: number): WakeBatch | null {
  return db.transaction((): WakeBatch | null => {
    db.query(
      `UPDATE wake_events SET status = 'expired', finished_at = ?
       WHERE session_id = ? AND status = 'pending' AND expires_at IS NOT NULL AND expires_at <= ?`,
    ).run(now, sessionId, now)
    const batchId = createId('wake-batch')
    const claimed = db
      .query(
        `UPDATE wake_events SET status = 'judging', batch_id = ?, attempts = attempts + 1, error = NULL, hold = NULL
         WHERE session_id = ? AND status = 'pending' AND available_at <= ?`,
      )
      .run(batchId, sessionId, now)
    if (claimed.changes === 0) return null
    return { batchId, sessionId, events: batchEvents(db, batchId) }
  })()
}

export function batchEvents(db: Database, batchId: string) {
  return db
    .query<WakeRow, [string]>('SELECT * FROM wake_events WHERE batch_id = ? ORDER BY occurred_at ASC, rowid ASC')
    .all(batchId)
    .map(toWakeDTO)
}

/** Moves a claimed batch on. Terminal states also record when it finished. */
export function markWakes(
  db: Database,
  batchId: string,
  status: Exclude<WakeStatus, 'pending' | 'judging'>,
  now: number,
  details: { reason?: string | null; error?: string | null } = {},
) {
  const finishedAt = status === 'speaking' ? null : now
  db.query(
    `UPDATE wake_events
     SET status = ?, finished_at = ?, reason = COALESCE(?, reason), error = COALESCE(?, error)
     WHERE batch_id = ? AND status IN ('judging', 'speaking')`,
  ).run(status, finishedAt, details.reason ?? null, details.error ?? null, batchId)
}

/** The decision failed: try again later with backoff, or give up after the last attempt. */
export function retryWakes(db: Database, batchId: string, error: string, now: number) {
  db.transaction(() => {
    db.query(
      `UPDATE wake_events SET status = 'failed', error = ?, finished_at = ?
       WHERE batch_id = ? AND status = 'judging' AND attempts >= ?`,
    ).run(error, now, batchId, MAX_WAKE_ATTEMPTS)
    const pending = db
      .query<{ id: string; attempts: number }, [string]>(
        `SELECT id, attempts FROM wake_events WHERE batch_id = ? AND status = 'judging'`,
      )
      .all(batchId)
    for (const row of pending) {
      const delay = RETRY_BASE_MS * 2 ** (row.attempts - 1)
      db.query(
        `UPDATE wake_events SET status = 'pending', batch_id = NULL, error = ?, available_at = ? WHERE id = ?`,
      ).run(error, now + delay, row.id)
    }
  })()
}

/** Put a batch back untouched (the chat got busy, or the server is stopping); it does not count as an attempt. */
export function requeueWakes(db: Database, batchId: string) {
  db.query(
    `UPDATE wake_events SET status = 'pending', batch_id = NULL, attempts = MAX(attempts - 1, 0)
     WHERE batch_id = ? AND status IN ('judging', 'speaking')`,
  ).run(batchId)
}

/** A rule holds a claimed batch back until `until`. Not an attempt; released early when the rules change. */
export function holdWakes(db: Database, batchId: string, hold: WakeHold, until: number, reason: string) {
  db.query(
    `UPDATE wake_events
     SET status = 'pending', batch_id = NULL, attempts = MAX(attempts - 1, 0), hold = ?, available_at = ?, reason = ?
     WHERE batch_id = ? AND status IN ('judging', 'speaking')`,
  ).run(hold, until, reason, batchId)
}

/** Holds some events of a claimed batch (the ones quiet hours apply to); the rest stay claimed. */
export function holdWakeIds(db: Database, ids: string[], hold: WakeHold, until: number, reason: string) {
  const statement = db.query(
    `UPDATE wake_events
     SET status = 'pending', batch_id = NULL, attempts = MAX(attempts - 1, 0), hold = ?, available_at = ?, reason = ?
     WHERE id = ? AND status IN ('judging', 'speaking')`,
  )
  db.transaction(() => {
    for (const id of ids) statement.run(hold, until, reason, id)
  })()
}

/** Rules changed: everything a rule was holding is due again (and is checked again). Returns the chats. */
export function releaseHeldWakes(db: Database, now: number, sessionId?: string) {
  const held = `status = 'pending' AND hold IS NOT NULL${sessionId ? ' AND session_id = ?' : ''}`
  const scope = sessionId ? [sessionId] : []
  return db.transaction(() => {
    const sessions = db
      .query<{ session_id: string }, string[]>(`SELECT DISTINCT session_id FROM wake_events WHERE ${held}`)
      .all(...scope)
      .map((row) => row.session_id)
    db.query(`UPDATE wake_events SET available_at = MIN(available_at, ?) WHERE ${held}`).run(now, ...scope)
    return sessions
  })()
}

/**
 * Start times of proactive turns since `since`, one per batch: finished ones and the ones speaking
 * now. All chats when `sessionId` is omitted.
 */
export function wakeTurnTimes(db: Database, since: number, now: number, sessionId?: string) {
  const scope = sessionId ? [sessionId] : []
  return db
    .query<{ at: number }, (string | number)[]>(
      `SELECT MAX(COALESCE(finished_at, ?)) AS at FROM wake_events
       WHERE status IN ('notified', 'speaking') AND batch_id IS NOT NULL AND COALESCE(finished_at, ?) >= ?
       ${sessionId ? 'AND session_id = ?' : ''}
       GROUP BY batch_id`,
    )
    .all(now, now, since, ...scope)
    .map((row) => row.at)
}

export function getWakePolicy(db: Database): WakePolicy {
  return storedWakePolicy(getSetting(db, POLICY_KEY))
}

export function saveWakePolicy(db: Database, policy: WakePolicy) {
  setSetting(db, POLICY_KEY, JSON.stringify(policy))
}

/** Only an event that is still waiting can be cancelled. */
export function cancelWake(db: Database, id: string, now: number) {
  const result = db
    .query(`UPDATE wake_events SET status = 'cancelled', finished_at = ? WHERE id = ? AND status = 'pending'`)
    .run(now, id)
  return result.changes > 0
}

/** For each chat with pending events, when the earliest one is due. */
export function pendingWakeTimes(db: Database) {
  return db
    .query<{ session_id: string; due: number }, []>(
      `SELECT session_id, MIN(available_at) AS due FROM wake_events WHERE status = 'pending' GROUP BY session_id`,
    )
    .all()
    .map((row) => ({ sessionId: row.session_id, due: row.due }))
}

/** What this chat was already told, so the judge does not repeat it. */
export function recentNotified(db: Database, sessionId: string, since: number) {
  return db
    .query<WakeRow, [string, number]>(
      `SELECT * FROM wake_events WHERE session_id = ? AND status = 'notified' AND finished_at >= ?
       ORDER BY finished_at ASC, rowid ASC`,
    )
    .all(sessionId, since)
    .map(toWakeDTO)
}

/** Batches a previous server process left mid-flight. */
export function interruptedWakes(db: Database) {
  return db
    .query<{ batch_id: string; session_id: string; status: 'judging' | 'speaking' }, []>(
      `SELECT DISTINCT batch_id, session_id, status FROM wake_events
       WHERE status IN ('judging', 'speaking') AND batch_id IS NOT NULL`,
    )
    .all()
    .map((row) => ({ batchId: row.batch_id, sessionId: row.session_id, status: row.status }))
}

function toWakeDTO(row: WakeRow): WakeEventDTO {
  let payload: unknown = null
  if (row.payload) {
    try {
      payload = JSON.parse(row.payload)
    } catch {
      payload = row.payload
    }
  }
  return {
    id: row.id,
    sessionId: row.session_id,
    source: row.source,
    dedupeKey: row.dedupe_key,
    summary: row.summary,
    payload,
    occurredAt: row.occurred_at,
    availableAt: row.available_at,
    expiresAt: row.expires_at,
    status: row.status,
    attempts: row.attempts,
    batchId: row.batch_id,
    hold: row.hold,
    reason: row.reason,
    urgent: row.urgent !== 0,
    error: row.error,
    createdAt: row.created_at,
    finishedAt: row.finished_at,
  }
}
