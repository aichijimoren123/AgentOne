import type { Database } from 'bun:sqlite'
import type { ExtensionAPI, ToolDefinition } from '@earendil-works/pi-coding-agent'
import { getSession } from './db.ts'
import { parseScheduleInput, MIN_INTERVAL_MINUTES } from './schedule.ts'
import { createSchedule, deleteSchedule, getSchedule, listSchedules } from './schedule-store.ts'
import type { ScheduleDTO } from './types.ts'
import { getWakePolicy } from './wake-store.ts'
import { formatZoned, weekdayName, zonedParts } from './zoned-time.ts'

/** Tools that change the desk's timers. Refused in wake turns, so an event cannot set up more wake-ups. */
export const scheduleToolNames = ['create_schedule', 'list_schedules', 'cancel_schedule']

type Context = {
  db: Database
  sessionId: string
  now: () => number
  onChange: () => void
}

/**
 * Lets the agent set reminders and check-ins for this chat when the user asks ("remind me at 9",
 * "check the build every hour"). A schedule only wakes the chat; whether it then speaks is decided
 * like any background event.
 */
export function scheduleToolsExtension(context: Context) {
  const { db, sessionId, now, onChange } = context
  const timeZone = () => getWakePolicy(db).timeZone
  const clock = () => {
    const at = now()
    const zone = timeZone()
    return `${formatZoned(at, zone)} ${weekdayName(zonedParts(zone, at).weekday)} (${zone})`
  }
  const ok = (text: string) => ({ content: [{ type: 'text' as const, text }], details: undefined })

  const create: ToolDefinition = {
    name: 'create_schedule',
    label: 'Schedule',
    description: [
      'Set a reminder or check-in for this chat, when the user asks you to remind them, follow up, or check something later or regularly.',
      'When it fires you are woken with the note and decide whether to tell the user; you can read files then, but not run commands or edit.',
      `Give exactly one of: inMinutes (once, relative), at (once, local "YYYY-MM-DD HH:MM"), dailyAt ("HH:MM", optionally with days), everyMinutes (at least ${MIN_INTERVAL_MINUTES}).`,
      "Times are in the user's time zone. Call list_schedules first if you need the current local time.",
      'For a check whose answer a command can give (CI status, disk space, an HTTP probe), set command: it runs on the schedule and you are woken with its exit code and output, so nothing is said when all is well. The user approves the command once, when you create it.',
    ].join(' '),
    promptSnippet: 'Set a reminder or recurring check-in for this chat',
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false },
    parameters: {
      type: 'object',
      properties: {
        note: {
          type: 'string',
          description: 'What to remind about or check, in a sentence. You will read it when it fires.',
        },
        inMinutes: { type: 'integer', minimum: 1, description: 'Once, this many minutes from now.' },
        at: { type: 'string', description: 'Once, at this local date and time: YYYY-MM-DD HH:MM.' },
        dailyAt: { type: 'string', description: 'Every day at this local time: HH:MM, 24-hour.' },
        days: {
          type: 'array',
          items: { type: 'string', enum: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] },
          description: 'With dailyAt only: just these weekdays.',
        },
        everyMinutes: {
          type: 'integer',
          minimum: MIN_INTERVAL_MINUTES,
          description: 'Repeat every this many minutes.',
        },
        command: {
          type: 'string',
          description:
            'Optional: a shell command to run in the project at each run; its result is what you are woken with.',
        },
        timeoutMinutes: {
          type: 'integer',
          minimum: 1,
          maximum: 60,
          description: 'With command: stop it after this many minutes. Default 5.',
        },
        duringQuietHours: {
          type: 'boolean',
          description: 'Only when the user explicitly asks to be told even during their quiet hours.',
        },
      },
      required: ['note'],
      additionalProperties: false,
    },
    async execute(_id, params) {
      const parsed = parseScheduleInput(params, { timeZone: timeZone(), now: now() })
      if (typeof parsed === 'string') throw new Error(parsed)
      const host = getSession(db, sessionId)?.host
      if (parsed.command && host) {
        throw new Error(
          `Scheduled commands run on the desk machine, and this project is on the SSH host ${host}. Schedule a reminder without a command instead.`,
        )
      }
      const created = createSchedule(db, { sessionId, ...parsed, createdBy: 'model' }, now())
      if (typeof created === 'string') throw new Error(created)
      onChange()
      const check = created.command ? ` It runs \`${created.command}\` each time.` : ''
      return ok(`Scheduled ${created.id}: ${created.description}.${check} ${nextLine(created)} Now: ${clock()}.`)
    },
  }

  const list: ToolDefinition = {
    name: 'list_schedules',
    label: 'Schedules',
    description: "List this chat's reminders and check-ins with their ids, and show the current local time.",
    promptSnippet: "List this chat's reminders and the current local time",
    annotations: { readOnlyHint: true, openWorldHint: false },
    parameters: { type: 'object', properties: {}, additionalProperties: false },
    async execute() {
      const schedules = listSchedules(db, sessionId)
      const lines = schedules.map(
        (item) =>
          `- ${item.id}: "${item.note}" — ${item.description}.${item.command ? ` Runs \`${item.command}\`.` : ''} ${item.enabled ? nextLine(item) : 'Paused or finished.'}`,
      )
      return ok(
        [`Now: ${clock()}.`, schedules.length ? 'Schedules:' : 'No schedules in this chat.', ...lines].join('\n'),
      )
    },
  }

  const cancel: ToolDefinition = {
    name: 'cancel_schedule',
    label: 'Cancel schedule',
    description: "Delete one of this chat's schedules by id, when the user no longer wants it.",
    promptSnippet: 'Cancel a reminder or check-in',
    annotations: { readOnlyHint: false, destructiveHint: true, openWorldHint: false },
    parameters: {
      type: 'object',
      properties: { id: { type: 'string', description: 'The schedule id from list_schedules.' } },
      required: ['id'],
      additionalProperties: false,
    },
    async execute(_id, params) {
      const id = (params as { id: string }).id
      const schedule = getSchedule(db, id)
      // Another chat's schedule is not this chat's to touch, and its existence is not this chat's business.
      if (!schedule || schedule.sessionId !== sessionId) throw new Error(`No schedule ${id} in this chat.`)
      deleteSchedule(db, id)
      onChange()
      return ok(`Cancelled ${id}: "${schedule.note}".`)
    },
  }

  return (pi: ExtensionAPI) => {
    for (const tool of [create, list, cancel]) pi.registerTool(tool)
  }

  function nextLine(schedule: ScheduleDTO) {
    return schedule.nextRunAt === null
      ? 'It will not fire again.'
      : `Next: ${formatZoned(schedule.nextRunAt, timeZone())}.`
  }
}
