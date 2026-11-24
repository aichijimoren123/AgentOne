import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSession } from '../chat/session-store.ts'
import { listProjects } from '../projects/project-store.ts'
import { openDatabase } from '../db/database.ts'
import {
  DAY_MS,
  defaultWakePolicy,
  evaluateWakePolicy,
  HOUR_MS,
  parseWakePolicy,
  quietHoursEnd,
  storedWakePolicy,
  type WakePolicy,
} from './wake-policy.ts'
import { enqueueWake, getWake, markWakes } from './wake-store.ts'

const utc = (iso: string) => Date.parse(`${iso}Z`)
const policy = (changes: Partial<WakePolicy> = {}): WakePolicy => ({
  enabled: true,
  quietHours: null,
  timeZone: 'UTC',
  maxPerChatPerHour: null,
  maxPerDay: null,
  ...changes,
})
const verdict = (
  changes: Partial<WakePolicy>,
  now: number,
  extra: { chatTurns?: number[]; dayTurns?: number[]; chatEnabled?: boolean } = {},
) =>
  evaluateWakePolicy({
    policy: policy(changes),
    now,
    chatEnabled: extra.chatEnabled ?? true,
    chatTurns: extra.chatTurns ?? [],
    dayTurns: extra.dayTurns ?? [],
  })

let dirs: string[] = []
afterEach(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  dirs = []
})

test('quiet hours that wrap midnight hold until they end, to the second', () => {
  const night = policy({ quietHours: { start: '22:00', end: '08:00' } })
  expect(quietHoursEnd(night, utc('2026-03-02T21:59:59'))).toBeNull()
  expect(quietHoursEnd(night, utc('2026-03-02T22:00:00'))).toBe(utc('2026-03-03T08:00:00'))
  expect(quietHoursEnd(night, utc('2026-03-03T03:12:45.250'))).toBe(utc('2026-03-03T08:00:00'))
  expect(quietHoursEnd(night, utc('2026-03-03T08:00:00'))).toBeNull()

  const lunch = policy({ quietHours: { start: '12:00', end: '13:30' } })
  expect(quietHoursEnd(lunch, utc('2026-03-03T12:45:00'))).toBe(utc('2026-03-03T13:30:00'))
  expect(quietHoursEnd(lunch, utc('2026-03-03T11:00:00'))).toBeNull()
})

test('quiet hours are read in the policy time zone', () => {
  // 23:30 in Shanghai (UTC+8) is 15:30 UTC.
  const shanghai = policy({ quietHours: { start: '22:00', end: '07:00' }, timeZone: 'Asia/Shanghai' })
  expect(quietHoursEnd(shanghai, utc('2026-03-03T15:30:00'))).toBe(utc('2026-03-03T23:00:00'))
  expect(quietHoursEnd(shanghai, utc('2026-03-03T13:00:00'))).toBeNull()
})

test('the switches drop events; quiet hours and limits hold them; the earliest rule wins', () => {
  const now = utc('2026-03-03T10:00:00')
  expect(verdict({ enabled: false }, now)).toMatchObject({ action: 'suppress' })
  expect(verdict({}, now, { chatEnabled: false })).toMatchObject({
    action: 'suppress',
    reason: expect.stringContaining('muted'),
  })
  expect(verdict({ quietHours: { start: '09:00', end: '11:00' } }, now)).toMatchObject({
    action: 'defer',
    hold: 'quiet-hours',
    until: utc('2026-03-03T11:00:00'),
  })
  expect(verdict({}, now)).toEqual({ action: 'allow' })

  // Two turns in the last hour, limit two: wait until the older one is an hour old.
  const chatTurns = [now - 50 * 60_000, now - 10 * 60_000, now - 2 * HOUR_MS]
  expect(verdict({ maxPerChatPerHour: 2 }, now, { chatTurns })).toMatchObject({
    action: 'defer',
    hold: 'chat-limit',
    until: now + 10 * 60_000,
  })
  expect(verdict({ maxPerChatPerHour: 3 }, now, { chatTurns })).toEqual({ action: 'allow' })

  const dayTurns = [now - 23 * HOUR_MS, now - HOUR_MS]
  expect(verdict({ maxPerDay: 2 }, now, { dayTurns })).toMatchObject({
    action: 'defer',
    hold: 'daily-limit',
    until: now - 23 * HOUR_MS + DAY_MS,
  })
  expect(verdict({ enabled: false, quietHours: { start: '09:00', end: '11:00' } }, now).action).toBe('suppress')
})

test('policy input is checked field by field, and a broken stored policy falls back to defaults', () => {
  const current = policy()
  expect(parseWakePolicy({ maxPerDay: 5 }, current)).toEqual({ ...current, maxPerDay: 5 })
  expect(parseWakePolicy({ quietHours: { start: '23:00', end: '06:30' } }, current)).toMatchObject({
    quietHours: { start: '23:00', end: '06:30' },
  })
  expect(
    parseWakePolicy(
      { quietHours: null, maxPerChatPerHour: null },
      { ...current, quietHours: { start: '01:00', end: '02:00' } },
    ),
  ).toMatchObject({
    quietHours: null,
    maxPerChatPerHour: null,
  })
  expect(typeof parseWakePolicy({ quietHours: { start: '25:00', end: '06:00' } }, current)).toBe('string')
  expect(typeof parseWakePolicy({ quietHours: { start: '06:00', end: '06:00' } }, current)).toBe('string')
  expect(typeof parseWakePolicy({ maxPerDay: 0 }, current)).toBe('string')
  expect(typeof parseWakePolicy({ maxPerDay: 2.5 }, current)).toBe('string')
  expect(typeof parseWakePolicy({ enabled: 'yes' }, current)).toBe('string')
  expect(typeof parseWakePolicy({ timeZone: 'Mars/Olympus' }, current)).toBe('string')
  expect(typeof parseWakePolicy([], current)).toBe('string')

  expect(storedWakePolicy(null)).toEqual(defaultWakePolicy())
  expect(storedWakePolicy('{not json')).toEqual(defaultWakePolicy())
  expect(storedWakePolicy(JSON.stringify({ maxPerDay: 7 })).maxPerDay).toBe(7)
})

test('an older wake queue is rebuilt in place: rows kept, new statuses and holds allowed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-wake-migrate-'))
  dirs.push(dir)
  let db = openDatabase(dir, dir)
  const sessionId = createSession(db, listProjects(db)[0].id, 'old').id
  // The first wake release: no 'suppressed', no hold column.
  db.exec(`DROP TABLE wake_events;
    CREATE TABLE wake_events (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id),
      source TEXT NOT NULL CHECK (source IN ('manual', 'schedule', 'webhook', 'task')),
      dedupe_key TEXT NOT NULL, summary TEXT NOT NULL, payload TEXT, occurred_at INTEGER NOT NULL,
      available_at INTEGER NOT NULL, expires_at INTEGER,
      status TEXT NOT NULL CHECK (status IN ('pending', 'judging', 'speaking', 'silent', 'notified', 'failed', 'expired', 'cancelled')),
      attempts INTEGER NOT NULL DEFAULT 0, batch_id TEXT, reason TEXT, error TEXT,
      created_at INTEGER NOT NULL, finished_at INTEGER
    );`)
  db.query(
    `INSERT INTO wake_events (id, session_id, source, dedupe_key, summary, payload, occurred_at, available_at, status, attempts, batch_id, reason, created_at, finished_at)
     VALUES ('wake_old', ?, 'manual', 'k', 'Old event', '{"a":1}', 1, 1, 'notified', 1, 'b1', 'Told them.', 1, 2)`,
  ).run(sessionId)
  db.exec('ALTER TABLE sessions DROP COLUMN wake_enabled')
  db.close()

  db = openDatabase(dir, dir)
  try {
    expect(getWake(db, 'wake_old')).toMatchObject({
      summary: 'Old event',
      payload: { a: 1 },
      status: 'notified',
      batchId: 'b1',
      reason: 'Told them.',
      hold: null,
    })
    const { event } = enqueueWake(db, { sessionId, source: 'manual', summary: 'New' }, 10)
    db.query(`UPDATE wake_events SET status = 'judging', batch_id = 'b2' WHERE id = ?`).run(event.id)
    markWakes(db, 'b2', 'suppressed', 11, { reason: 'Muted.' })
    expect(getWake(db, event.id)?.status).toBe('suppressed')
    expect(enqueueWake(db, { sessionId, source: 'manual', summary: 'Dup', dedupeKey: 'k' }, 12).created).toBe(false)
    const indexes = db
      .query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type = 'index' AND tbl_name = 'wake_events'`)
      .all()
    expect(indexes.map((index) => index.name)).toEqual(
      expect.arrayContaining(['idx_wake_dedupe', 'idx_wake_status', 'idx_wake_batch']),
    )
    expect(
      db.query<{ wake_enabled: number }, [string]>('SELECT wake_enabled FROM sessions WHERE id = ?').get(sessionId)
        ?.wake_enabled,
    ).toBe(1)
  } finally {
    db.close()
  }
  // Opening again changes nothing.
  const again = openDatabase(dir, dir)
  expect(again.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM wake_events').get()?.n).toBe(2)
  expect(getWake(again, 'wake_old')?.reason).toBe('Told them.')
  again.close()
})
