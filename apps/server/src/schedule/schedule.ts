/**
 * When a schedule fires. A schedule turns into a wake event when it is due; the model still decides
 * whether that event is worth saying, and the desk's rules still apply.
 */

import { formatZoned, parseClock, validTimeZone, weekdayName, zonedParts, zonedToUtc } from './zoned-time.ts'

export type ScheduleSpec =
  | { kind: 'once'; at: number; timeZone: string }
  /** `days` are 0 (Sunday) to 6; null is every day. */
  | { kind: 'daily'; time: string; days: number[] | null; timeZone: string }
  | { kind: 'interval'; everyMinutes: number }

/** Shortest repeat; anything faster is a poll loop, not a reminder. */
export const MIN_INTERVAL_MINUTES = 15
const MAX_INTERVAL_MINUTES = 7 * 24 * 60
const MAX_ONCE_AHEAD_MS = 366 * 24 * 60 * 60 * 1000
const MAX_NOTE = 500
const DAY_NAMES = ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat']

/**
 * The flat shape the model tool and the HTTP API both take. Exactly one of `inMinutes`, `at`,
 * `dailyAt` and `everyMinutes`. Times are wall-clock in `timeZone`.
 */
export type ScheduleInput = {
  note?: unknown
  inMinutes?: unknown
  at?: unknown
  dailyAt?: unknown
  days?: unknown
  everyMinutes?: unknown
  /** A check: run this command on the schedule and wake the chat with its result. */
  command?: unknown
  timeoutMinutes?: unknown
  /** Its events go out even during quiet hours. */
  duringQuietHours?: unknown
}

export type ParsedSchedule = {
  note: string
  spec: ScheduleSpec
  command: string | null
  timeoutMs: number | null
  urgent: boolean
}

const MAX_COMMAND = 4_000
const MAX_CHECK_MINUTES = 60

/** Checks a request for a schedule. Returns the note and spec, or a message saying what is wrong. */
export function parseScheduleInput(
  input: unknown,
  context: { timeZone: string; now: number },
): ParsedSchedule | string {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return 'Send the schedule as an object.'
  const body = input as ScheduleInput
  const note = typeof body.note === 'string' ? body.note.trim() : ''
  if (!note) return 'Say what the schedule is for in note.'
  if (note.length > MAX_NOTE) return `Keep note under ${MAX_NOTE} characters.`
  const { timeZone, now } = context
  if (!validTimeZone(timeZone)) return 'The time zone is not known.'

  let command: string | null = null
  if (body.command !== undefined) {
    if (typeof body.command !== 'string' || !body.command.trim()) return 'command must be a shell command.'
    if (body.command.length > MAX_COMMAND)
      return `Keep command under ${MAX_COMMAND} characters; put long scripts in a file.`
    command = body.command
  }
  let timeoutMs: number | null = null
  if (body.timeoutMinutes !== undefined) {
    const minutes = body.timeoutMinutes
    if (!command) return 'timeoutMinutes only goes with command.'
    if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1 || minutes > MAX_CHECK_MINUTES) {
      return `timeoutMinutes must be a whole number from 1 to ${MAX_CHECK_MINUTES}.`
    }
    timeoutMs = minutes * 60_000
  }
  if (body.duringQuietHours !== undefined && typeof body.duringQuietHours !== 'boolean') {
    return 'duringQuietHours must be true or false.'
  }
  const extra = { command, timeoutMs, urgent: body.duringQuietHours === true }
  const parsed = parseWhen(body, note, timeZone, now)
  return typeof parsed === 'string' ? parsed : { ...parsed, ...extra }
}

function parseWhen(
  body: ScheduleInput,
  note: string,
  timeZone: string,
  now: number,
): { note: string; spec: ScheduleSpec } | string {
  const given = (['inMinutes', 'at', 'dailyAt', 'everyMinutes'] as const).filter((key) => body[key] !== undefined)
  if (given.length !== 1) return 'Give exactly one of inMinutes, at, dailyAt or everyMinutes.'
  if (body.days !== undefined && given[0] !== 'dailyAt') return 'days only goes with dailyAt.'

  switch (given[0]) {
    case 'inMinutes': {
      const minutes = body.inMinutes
      if (typeof minutes !== 'number' || !Number.isInteger(minutes) || minutes < 1) {
        return 'inMinutes must be a whole number of minutes, at least 1.'
      }
      const at = now + minutes * 60_000
      if (at - now > MAX_ONCE_AHEAD_MS) return 'That is more than a year away.'
      return { note, spec: { kind: 'once', at, timeZone } }
    }
    case 'at': {
      const at = parseLocalDateTime(body.at, timeZone)
      if (at === null) return 'at must be a local date and time like 2026-03-04 09:30.'
      if (at <= now)
        return `${formatZoned(at, timeZone)} has already passed (now ${formatZoned(now, timeZone)}, ${timeZone}).`
      if (at - now > MAX_ONCE_AHEAD_MS) return 'That is more than a year away.'
      return { note, spec: { kind: 'once', at, timeZone } }
    }
    case 'dailyAt': {
      if (typeof body.dailyAt !== 'string' || parseClock(body.dailyAt) === null) {
        return 'dailyAt must be a 24-hour time like 09:30.'
      }
      let days: number[] | null = null
      if (body.days !== undefined) {
        if (!Array.isArray(body.days) || body.days.length === 0) return 'days must list at least one weekday.'
        const picked = new Set<number>()
        for (const day of body.days) {
          const index = typeof day === 'string' ? DAY_NAMES.indexOf(day.toLowerCase().slice(0, 3)) : -1
          if (index < 0) return 'days must be weekday names: sun, mon, tue, wed, thu, fri, sat.'
          picked.add(index)
        }
        days = picked.size === 7 ? null : [...picked].sort((a, b) => a - b)
      }
      return { note, spec: { kind: 'daily', time: body.dailyAt, days, timeZone } }
    }
    case 'everyMinutes': {
      const every = body.everyMinutes
      if (
        typeof every !== 'number' ||
        !Number.isInteger(every) ||
        every < MIN_INTERVAL_MINUTES ||
        every > MAX_INTERVAL_MINUTES
      ) {
        return `everyMinutes must be a whole number from ${MIN_INTERVAL_MINUTES} to ${MAX_INTERVAL_MINUTES}.`
      }
      return { note, spec: { kind: 'interval', everyMinutes: every } }
    }
  }
}

/** The first time after `after` the schedule fires, or null when it never will again. */
export function nextRun(spec: ScheduleSpec, after: number): number | null {
  switch (spec.kind) {
    case 'once':
      return spec.at > after ? spec.at : null
    case 'interval':
      return after + spec.everyMinutes * 60_000
    case 'daily': {
      const minutes = parseClock(spec.time)
      if (minutes === null) return null
      const today = zonedParts(spec.timeZone, after)
      // Eight days covers "next week, same weekday" when today's slot has passed.
      for (let offset = 0; offset <= 7; offset++) {
        const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset))
        if (spec.days && !spec.days.includes(date.getUTCDay())) continue
        const at = zonedToUtc(
          spec.timeZone,
          date.getUTCFullYear(),
          date.getUTCMonth() + 1,
          date.getUTCDate(),
          Math.floor(minutes / 60),
          minutes % 60,
        )
        if (at > after) return at
      }
      return null
    }
  }
}

export function repeats(spec: ScheduleSpec) {
  return spec.kind !== 'once'
}

/** One line for people and for the model: "Every weekday at 09:00 (Asia/Shanghai)". */
export function describeSchedule(spec: ScheduleSpec) {
  switch (spec.kind) {
    case 'once':
      return `Once at ${formatZoned(spec.at, spec.timeZone)} (${spec.timeZone})`
    case 'interval':
      return spec.everyMinutes % 60 === 0
        ? `Every ${spec.everyMinutes / 60 === 1 ? 'hour' : `${spec.everyMinutes / 60} hours`}`
        : `Every ${spec.everyMinutes} minutes`
    case 'daily': {
      const days = spec.days
      const which = !days
        ? 'Every day'
        : days.join() === '1,2,3,4,5'
          ? 'Every weekday'
          : days.join() === '0,6'
            ? 'Every weekend day'
            : `Every ${days.map(weekdayName).join(', ')}`
      return `${which} at ${spec.time} (${spec.timeZone})`
    }
  }
}

/** Reads a stored spec. Null when it is not one this version understands. */
export function parseStoredSpec(raw: string): ScheduleSpec | null {
  try {
    const spec = JSON.parse(raw) as ScheduleSpec
    if (spec.kind === 'once' && typeof spec.at === 'number' && validTimeZone(spec.timeZone)) return spec
    if (spec.kind === 'interval' && Number.isInteger(spec.everyMinutes) && spec.everyMinutes > 0) return spec
    if (
      spec.kind === 'daily' &&
      parseClock(spec.time) !== null &&
      validTimeZone(spec.timeZone) &&
      (spec.days === null ||
        (Array.isArray(spec.days) && spec.days.every((day) => Number.isInteger(day) && day >= 0 && day <= 6)))
    ) {
      return spec
    }
  } catch {
    // Fall through.
  }
  return null
}

/** `YYYY-MM-DD HH:MM` (or with a `T`) as wall-clock time in `timeZone`. */
function parseLocalDateTime(value: unknown, timeZone: string): number | null {
  if (typeof value !== 'string') return null
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T]([01]\d|2[0-3]):([0-5]\d)$/.exec(value.trim())
  if (!match) return null
  const [year, month, day, hour, minute] = match.slice(1).map(Number)
  const check = new Date(Date.UTC(year, month - 1, day))
  if (check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null
  return zonedToUtc(timeZone, year, month, day, hour, minute)
}
