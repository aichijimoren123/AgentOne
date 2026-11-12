/**
 * Rules the desk applies before a background event may reach the model: a master switch, quiet
 * hours, and how often a chat (and all chats together) may speak up. Rules can only hold an event
 * back or drop it; whether to speak is always the model's call.
 */

export type WakePolicy = {
  /** Master switch. Off: events are recorded and dropped without asking the model. */
  enabled: boolean
  /** Local `HH:MM` window in `timeZone`. Events wait until it ends. `null` turns quiet hours off. */
  quietHours: { start: string; end: string } | null
  /** IANA zone the quiet hours are in. */
  timeZone: string
  /** Proactive turns per chat in any rolling hour. `null` is no limit. */
  maxPerChatPerHour: number | null
  /** Proactive turns across all chats in any rolling 24 hours. `null` is no limit. */
  maxPerDay: number | null
}

/** Why a held event is waiting. Released early when the policy or the chat setting changes. */
export type WakeHold = 'quiet-hours' | 'chat-limit' | 'daily-limit'

export type PolicyVerdict =
  | { action: 'allow' }
  | { action: 'suppress'; reason: string }
  | { action: 'defer'; hold: WakeHold; until: number; reason: string }

export const HOUR_MS = 60 * 60 * 1000
export const DAY_MS = 24 * HOUR_MS
const MAX_LIMIT = 1000

export function serverTimeZone() {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'
}

export function defaultWakePolicy(): WakePolicy {
  return { enabled: true, quietHours: null, timeZone: serverTimeZone(), maxPerChatPerHour: 3, maxPerDay: 20 }
}

/**
 * Decides what happens to a batch right now. `chatTurns` and `dayTurns` are the times of proactive
 * turns already taken in this chat in the last hour and in all chats in the last day.
 */
export function evaluateWakePolicy(input: {
  policy: WakePolicy
  chatEnabled: boolean
  now: number
  chatTurns: number[]
  dayTurns: number[]
}): PolicyVerdict {
  const { policy, now } = input
  if (!policy.enabled) return { action: 'suppress', reason: 'Background updates are turned off.' }
  if (!input.chatEnabled) return { action: 'suppress', reason: 'Background updates are muted for this chat.' }

  const quietEnd = quietHoursEnd(policy, now)
  if (quietEnd !== null) {
    return {
      action: 'defer',
      hold: 'quiet-hours',
      until: quietEnd,
      reason: `Held for quiet hours until ${policy.quietHours?.end} (${policy.timeZone}).`,
    }
  }

  const chat = limitReached(input.chatTurns, policy.maxPerChatPerHour, now, HOUR_MS)
  if (chat !== null) {
    return {
      action: 'defer',
      hold: 'chat-limit',
      until: chat,
      reason: `This chat already spoke up ${policy.maxPerChatPerHour} times in the last hour.`,
    }
  }
  const day = limitReached(input.dayTurns, policy.maxPerDay, now, DAY_MS)
  if (day !== null) {
    return {
      action: 'defer',
      hold: 'daily-limit',
      until: day,
      reason: `Chats already spoke up ${policy.maxPerDay} times in the last 24 hours.`,
    }
  }
  return { action: 'allow' }
}

/** When the quiet hours `now` falls in end, or `null` when `now` is outside them. */
export function quietHoursEnd(policy: Pick<WakePolicy, 'quietHours' | 'timeZone'>, now: number): number | null {
  if (!policy.quietHours) return null
  const start = parseClock(policy.quietHours.start)
  const end = parseClock(policy.quietHours.end)
  if (start === null || end === null || start === end) return null
  const { minutes, intoMinuteMs } = clockIn(policy.timeZone, now)
  const inside = start < end ? minutes >= start && minutes < end : minutes >= start || minutes < end
  if (!inside) return null
  const ahead = (end - minutes + 1440) % 1440
  // A DST shift inside the window can make this an hour off; the next check simply holds again.
  return now - intoMinuteMs + ahead * 60_000
}

/** With `limit` turns already in the window, when the oldest leaves it; `null` when there is room. */
function limitReached(turns: number[], limit: number | null, now: number, windowMs: number) {
  if (limit === null) return null
  const inWindow = turns.filter((time) => time > now - windowMs).sort((a, b) => a - b)
  if (inWindow.length < limit) return null
  return inWindow[inWindow.length - limit] + windowMs
}

/**
 * Checks a policy sent by a browser. Returns the policy, or a message saying what is wrong.
 * Fields that are absent keep their current value.
 */
export function parseWakePolicy(body: unknown, current: WakePolicy): WakePolicy | string {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Send the policy as a JSON object.'
  const input = body as Record<string, unknown>
  const next: WakePolicy = { ...current, quietHours: current.quietHours ? { ...current.quietHours } : null }

  if ('enabled' in input) {
    if (typeof input.enabled !== 'boolean') return 'enabled must be true or false.'
    next.enabled = input.enabled
  }
  if ('timeZone' in input) {
    if (typeof input.timeZone !== 'string' || !validTimeZone(input.timeZone)) return 'That is not a known time zone.'
    next.timeZone = input.timeZone
  }
  if ('quietHours' in input) {
    const quiet = input.quietHours
    if (quiet === null) {
      next.quietHours = null
    } else {
      const { start, end } = (quiet ?? {}) as Record<string, unknown>
      if (typeof start !== 'string' || typeof end !== 'string' || parseClock(start) === null || parseClock(end) === null) {
        return 'Quiet hours need a start and an end, like 22:00 and 08:00.'
      }
      if (start === end) return 'Quiet hours must start and end at different times.'
      next.quietHours = { start, end }
    }
  }
  for (const key of ['maxPerChatPerHour', 'maxPerDay'] as const) {
    if (!(key in input)) continue
    const value = input[key]
    if (value === null) {
      next[key] = null
      continue
    }
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > MAX_LIMIT) {
      return `${key} must be a whole number from 1 to ${MAX_LIMIT}, or null for no limit.`
    }
    next[key] = value
  }
  return next
}

/** Reads a stored policy, falling back to defaults field by field for anything missing or broken. */
export function storedWakePolicy(raw: string | null): WakePolicy {
  const defaults = defaultWakePolicy()
  if (!raw) return defaults
  try {
    const parsed = parseWakePolicy(JSON.parse(raw), defaults)
    return typeof parsed === 'string' ? defaults : parsed
  } catch {
    return defaults
  }
}

function parseClock(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value)
  return match ? Number(match[1]) * 60 + Number(match[2]) : null
}

function clockIn(timeZone: string, now: number) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hourCycle: 'h23',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(now))
  const part = (type: string) => Number(parts.find((item) => item.type === type)?.value ?? 0)
  return {
    minutes: (part('hour') % 24) * 60 + part('minute'),
    intoMinuteMs: part('second') * 1000 + (((now % 1000) + 1000) % 1000),
  }
}

function validTimeZone(timeZone: string) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone })
    return true
  } catch {
    return false
  }
}
