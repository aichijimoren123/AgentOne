/** Wall-clock time in an IANA zone, without a date library. Used by quiet hours and schedules. */

export type ZonedParts = {
  year: number
  month: number
  day: number
  hour: number
  minute: number
  second: number
  /** 0 is Sunday. */
  weekday: number
}

const formatters = new Map<string, Intl.DateTimeFormat>()
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

function formatter(timeZone: string) {
  let format = formatters.get(timeZone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      weekday: 'short',
    })
    formatters.set(timeZone, format)
  }
  return format
}

export function zonedParts(timeZone: string, ms: number): ZonedParts {
  const parts = formatter(timeZone).formatToParts(new Date(ms))
  const value = (type: string) => parts.find((part) => part.type === type)?.value ?? ''
  return {
    year: Number(value('year')),
    month: Number(value('month')),
    day: Number(value('day')),
    hour: Number(value('hour')) % 24,
    minute: Number(value('minute')),
    second: Number(value('second')),
    weekday: WEEKDAYS.indexOf(value('weekday')),
  }
}

/**
 * The instant a wall-clock time happens in `timeZone`. A time skipped by a DST jump lands just after
 * the jump; a repeated one picks the first occurrence.
 */
export function zonedToUtc(timeZone: string, year: number, month: number, day: number, hour: number, minute: number) {
  const wall = Date.UTC(year, month - 1, day, hour, minute)
  const first = wall - offsetAt(timeZone, wall)
  const second = wall - offsetAt(timeZone, first)
  if (second === first) return first
  // The offset changed between the guesses. If the second guess holds, it is the answer; if neither
  // holds, the time falls in a DST gap and the later candidate is just after the jump.
  return wall - offsetAt(timeZone, second) === second ? second : Math.max(first, second)
}

/** `2026-03-03 09:30` in `timeZone`. */
export function formatZoned(ms: number, timeZone: string) {
  const p = zonedParts(timeZone, ms)
  return `${p.year}-${pad(p.month)}-${pad(p.day)} ${pad(p.hour)}:${pad(p.minute)}`
}

/** Minutes after midnight for `HH:MM`, or null. */
export function parseClock(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

export function validTimeZone(timeZone: string) {
  try {
    formatter(timeZone)
    return true
  } catch {
    return false
  }
}

export function serverTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

export function weekdayName(day: number) {
  return WEEKDAYS[day] ?? '?'
}

function offsetAt(timeZone: string, ms: number) {
  const p = zonedParts(timeZone, ms)
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second)
  return asUtc - Math.floor(ms / 1000) * 1000
}

function pad(value: number) {
  return String(value).padStart(2, '0')
}
