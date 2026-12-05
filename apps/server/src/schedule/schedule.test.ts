import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type FauxProviderHandle } from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from '../app.ts'
import { createSession } from '../chat/session-store.ts'
import { listProjects } from '../projects/project-store.ts'
import { openDatabase } from '../db/database.ts'
import { describeSchedule, nextRun, parseScheduleInput, type ScheduleSpec } from './schedule.ts'
import { createSchedule, fireSchedule, getSchedule, listSchedules, MAX_SCHEDULES_PER_CHAT } from './schedule-store.ts'
import { claimWakes, getWake } from '../wake/wake-store.ts'
import type { MessageDTO, ScheduleDTO, WakeEventDTO } from '../types.ts'

const utc = (iso: string) => Date.parse(`${iso}Z`)
const MODEL = 'faux/faux-1'
const LOCAL = '127.0.0.1'

// ---------------------------------------------------------------------------------------------
// When schedules fire

test('a request names exactly one kind of time, in the given zone', () => {
  const context = { timeZone: 'Asia/Shanghai', now: utc('2026-03-03T02:00:00') } // 10:00 local, a Tuesday
  expect(parseScheduleInput({ note: 'Stand up', inMinutes: 30 }, context)).toEqual({
    note: 'Stand up',
    spec: { kind: 'once', at: utc('2026-03-03T02:30:00'), timeZone: 'Asia/Shanghai' },
    command: null,
    timeoutMs: null,
    urgent: false,
  })
  expect(
    parseScheduleInput(
      { note: 'CI red?', everyMinutes: 60, command: 'gh run list -L 1', timeoutMinutes: 2, duringQuietHours: true },
      context,
    ),
  ).toMatchObject({
    command: 'gh run list -L 1',
    timeoutMs: 120_000,
    urgent: true,
  })
  expect(parseScheduleInput({ note: 'Ship', at: '2026-03-04 09:30' }, context)).toMatchObject({
    spec: { kind: 'once', at: utc('2026-03-04T01:30:00') },
  })
  expect(parseScheduleInput({ note: 'Standup', dailyAt: '09:00', days: ['Mon', 'fri', 'mon'] }, context)).toMatchObject(
    {
      spec: { kind: 'daily', time: '09:00', days: [1, 5], timeZone: 'Asia/Shanghai' },
    },
  )
  expect(
    parseScheduleInput(
      { note: 'All week', dailyAt: '09:00', days: ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'] },
      context,
    ),
  ).toMatchObject({
    spec: { days: null },
  })
  expect(parseScheduleInput({ note: 'CI', everyMinutes: 60 }, context)).toMatchObject({
    spec: { kind: 'interval', everyMinutes: 60 },
  })

  const errors = [
    { inMinutes: 5 },
    { note: '  ', inMinutes: 5 },
    { note: 'x' },
    { note: 'x', inMinutes: 5, dailyAt: '09:00' },
    { note: 'x', inMinutes: 0 },
    { note: 'x', inMinutes: 1.5 },
    { note: 'x', at: '2026-03-03 09:00' },
    { note: 'x', at: '2026-02-30 09:00' },
    { note: 'x', at: 'tomorrow' },
    { note: 'x', at: '2027-06-01 09:00' },
    { note: 'x', dailyAt: '9:00' },
    { note: 'x', dailyAt: '09:00', days: [] },
    { note: 'x', dailyAt: '09:00', days: ['someday'] },
    { note: 'x', inMinutes: 5, days: ['mon'] },
    { note: 'x', everyMinutes: 10 },
    { note: 'x'.repeat(501), inMinutes: 5 },
    { note: 'x', inMinutes: 5, command: '  ' },
    { note: 'x', inMinutes: 5, timeoutMinutes: 3 },
    { note: 'x', inMinutes: 5, command: 'true', timeoutMinutes: 90 },
    { note: 'x', inMinutes: 5, duringQuietHours: 'yes' },
  ]
  for (const input of errors) expect(typeof parseScheduleInput(input, context)).toBe('string')
  expect(parseScheduleInput({ note: 'x', at: '2026-03-03 09:00' }, context)).toContain('already passed')
})

test('daily runs follow the local clock and weekdays', () => {
  const shanghai = (time: string, days: number[] | null = null): ScheduleSpec => ({
    kind: 'daily',
    time,
    days,
    timeZone: 'Asia/Shanghai',
  })
  const tuesday10am = utc('2026-03-03T02:00:00')
  expect(nextRun(shanghai('11:00'), tuesday10am)).toBe(utc('2026-03-03T03:00:00'))
  expect(nextRun(shanghai('09:00'), tuesday10am)).toBe(utc('2026-03-04T01:00:00'))
  expect(nextRun(shanghai('10:00'), tuesday10am)).toBe(utc('2026-03-04T02:00:00'))
  expect(nextRun(shanghai('09:00', [1]), tuesday10am)).toBe(utc('2026-03-09T01:00:00'))
  expect(nextRun(shanghai('11:00', [2]), tuesday10am)).toBe(utc('2026-03-03T03:00:00'))
  expect(nextRun(shanghai('09:00', [2]), tuesday10am)).toBe(utc('2026-03-10T01:00:00'))
  // Late evening in Shanghai is already the next UTC day; the local date is what counts.
  expect(nextRun(shanghai('23:30'), utc('2026-03-03T15:00:00'))).toBe(utc('2026-03-03T15:30:00'))

  expect(nextRun({ kind: 'interval', everyMinutes: 30 }, tuesday10am)).toBe(tuesday10am + 30 * 60_000)
  expect(nextRun({ kind: 'once', at: tuesday10am + 1, timeZone: 'UTC' }, tuesday10am)).toBe(tuesday10am + 1)
  expect(nextRun({ kind: 'once', at: tuesday10am, timeZone: 'UTC' }, tuesday10am)).toBeNull()
})

test('daily runs survive daylight saving changes', () => {
  const newYork = (time: string): ScheduleSpec => ({ kind: 'daily', time, days: null, timeZone: 'America/New_York' })
  // 2026-03-08 02:00 jumps to 03:00. 02:30 does not exist that day: run just after the jump.
  expect(nextRun(newYork('02:30'), utc('2026-03-07T17:00:00'))).toBe(utc('2026-03-08T07:30:00'))
  expect(nextRun(newYork('02:30'), utc('2026-03-08T07:30:00'))).toBe(utc('2026-03-09T06:30:00'))
  expect(nextRun(newYork('09:00'), utc('2026-03-07T15:00:00'))).toBe(utc('2026-03-08T13:00:00'))
  // 2026-11-01 02:00 falls back to 01:00. 01:30 happens twice: the first one counts.
  expect(nextRun(newYork('01:30'), utc('2026-10-31T16:00:00'))).toBe(utc('2026-11-01T05:30:00'))
})

test('schedules describe themselves in one line', () => {
  expect(describeSchedule({ kind: 'daily', time: '09:00', days: [1, 2, 3, 4, 5], timeZone: 'UTC' })).toBe(
    'Every weekday at 09:00 (UTC)',
  )
  expect(describeSchedule({ kind: 'daily', time: '10:00', days: [0, 6], timeZone: 'UTC' })).toBe(
    'Every weekend day at 10:00 (UTC)',
  )
  expect(describeSchedule({ kind: 'daily', time: '08:15', days: [1, 3], timeZone: 'UTC' })).toBe(
    'Every Mon, Wed at 08:15 (UTC)',
  )
  expect(describeSchedule({ kind: 'daily', time: '08:15', days: null, timeZone: 'UTC' })).toBe(
    'Every day at 08:15 (UTC)',
  )
  expect(describeSchedule({ kind: 'interval', everyMinutes: 60 })).toBe('Every hour')
  expect(describeSchedule({ kind: 'interval', everyMinutes: 120 })).toBe('Every 2 hours')
  expect(describeSchedule({ kind: 'interval', everyMinutes: 45 })).toBe('Every 45 minutes')
  expect(describeSchedule({ kind: 'once', at: utc('2026-03-04T01:30:00'), timeZone: 'Asia/Shanghai' })).toBe(
    'Once at 2026-03-04 09:30 (Asia/Shanghai)',
  )
})

// ---------------------------------------------------------------------------------------------
// Stored schedules

test('a due run fires once, missed runs collapse, a one-off ends, and a waiting repeat is replaced by the next', () => {
  const dir = mkdtempSync(join(tmpdir(), 'desk-schedule-'))
  const db = openDatabase(dir, dir)
  try {
    const sessionId = createSession(db, listProjects(db)[0].id, 'chat').id
    const t0 = utc('2026-03-03T00:00:00')
    const once = createSchedule(
      db,
      { sessionId, note: 'Once', spec: { kind: 'once', at: t0 + 60_000, timeZone: 'UTC' }, createdBy: 'user' },
      t0,
    ) as ScheduleDTO
    expect(once.nextRunAt).toBe(t0 + 60_000)
    expect(fireSchedule(db, once.id, t0)).toBeNull() // Not due yet.

    // The server was off for three hours past the run: one late event, then the schedule is done.
    const late = t0 + 3 * 60 * 60_000
    const fired = fireSchedule(db, once.id, late)!
    expect(fired.created).toBe(true)
    expect(fired.event!).toMatchObject({
      source: 'schedule',
      summary: 'Once',
      occurredAt: t0 + 60_000,
      expiresAt: null,
    })
    expect(fired.event!.payload).toMatchObject({ scheduleId: once.id, lateMinutes: 179, setUpBy: 'the user' })
    expect(getSchedule(db, once.id)).toMatchObject({ enabled: false, nextRunAt: null, runCount: 1, lastRunAt: late })
    expect(fireSchedule(db, once.id, late + 1)).toBeNull()
    // Even if the same run were somehow due again, it is one event.
    db.query('UPDATE wake_schedules SET enabled = 1, next_run_at = ? WHERE id = ?').run(t0 + 60_000, once.id)
    expect(fireSchedule(db, once.id, late + 2)?.created).toBe(false)

    const every = createSchedule(
      db,
      { sessionId, note: 'Poll', spec: { kind: 'interval', everyMinutes: 15 }, createdBy: 'model' },
      t0,
    ) as ScheduleDTO
    const first = fireSchedule(db, every.id, t0 + 15 * 60_000)!.event!
    expect(first.expiresAt).toBe(t0 + 30 * 60_000)
    expect(first.payload).toMatchObject({ setUpBy: 'the assistant, when the user asked' })
    const second = fireSchedule(db, every.id, t0 + 30 * 60_000)!.event!
    // Claimed at the second run: the first one has expired instead of stacking up.
    const batch = claimWakes(db, sessionId, t0 + 30 * 60_000)!
    expect(batch.events.map((event) => event.id)).toContain(second.id)
    expect(batch.events.map((event) => event.id)).not.toContain(first.id)
    expect(getWake(db, first.id)?.status).toBe('expired')

    // A schedule this version cannot read is listed, off, and never due.
    db.query(`UPDATE wake_schedules SET spec = '{"kind":"cron"}', next_run_at = 1 WHERE id = ?`).run(every.id)
    expect(getSchedule(db, every.id)).toMatchObject({
      enabled: false,
      nextRunAt: null,
      description: 'Unreadable schedule',
    })
    expect(fireSchedule(db, every.id, late)).toBeNull()
    expect(
      db.query<{ enabled: number }, [string]>('SELECT enabled FROM wake_schedules WHERE id = ?').get(every.id)?.enabled,
    ).toBe(0)

    for (let i = listSchedules(db, sessionId).filter((item) => item.enabled).length; i < MAX_SCHEDULES_PER_CHAT; i++) {
      createSchedule(
        db,
        { sessionId, note: `n${i}`, spec: { kind: 'interval', everyMinutes: 60 }, createdBy: 'user' },
        t0,
      )
    }
    expect(
      createSchedule(
        db,
        { sessionId, note: 'one too many', spec: { kind: 'interval', everyMinutes: 60 }, createdBy: 'user' },
        t0,
      ),
    ).toContain('already has')
  } finally {
    db.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

// ---------------------------------------------------------------------------------------------
// Through the app

let desk: ReturnType<typeof createApp>
let dir: string
let faux: FauxProviderHandle
let runtime: ModelRuntime

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-schedule-'))
  mkdirSync(join(dir, 'workspace'))
  runtime = await ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath: null, refreshOnCreate: false })
  faux = fauxProvider({ tokensPerSecond: 100_000 })
  runtime.registerNativeProvider(faux.provider)
  desk = open()
})

afterEach(async () => {
  await desk.close()
  rmSync(dir, { recursive: true, force: true })
})

function open() {
  return createApp({
    dataDir: join(dir, 'data'),
    defaultWorkspace: join(dir, 'workspace'),
    modelRuntime: runtime,
    agentDir: join(dir, 'pi-agent'),
    extraModels: faux.models,
  })
}

const decide = (notify: boolean, reason: string) =>
  fauxAssistantMessage([fauxToolCall('decide', { notify, reason })], { stopReason: 'toolUse' })
/** The final message of a reply: the turn ends with it. */
const say = (text: string) =>
  fauxAssistantMessage([fauxToolCall('send_message', { text, last: true })], { stopReason: 'toolUse' })

test('a schedule set up from the desk fires as a wake event and the chat speaks', async () => {
  const cookie = await pair()
  const id = await newSession(cookie)
  const created = await post(
    `/api/sessions/${id}/schedules`,
    { note: 'Check the release notes', dailyAt: '09:00' },
    cookie,
  )
  expect(created.status).toBe(201)
  const schedule = (await readJson(created)).schedule as ScheduleDTO
  expect(schedule).toMatchObject({ createdBy: 'user', enabled: true, sessionTitle: 'New chat' })
  expect(schedule.nextRunAt).toBeGreaterThan(Date.now())
  expect((await post(`/api/sessions/${id}/schedules`, { note: 'x', everyMinutes: 5 }, cookie)).status).toBe(400)

  let woke = ''
  faux.setResponses([
    decide(true, 'The user asked for this reminder.'),
    (context) => {
      woke = JSON.stringify(context.messages.at(-1))
      return say('Time to check the release notes.')
    },
  ])
  desk.db.query('UPDATE wake_schedules SET next_run_at = ? WHERE id = ?').run(Date.now() - 1000, schedule.id)
  desk.scheduler.check()
  await desk.waker.idle()

  const [wake] = (await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes as WakeEventDTO[]
  expect(wake).toMatchObject({ source: 'schedule', summary: 'Check the release notes', status: 'notified' })
  expect(woke).toContain('reminders or check-ins the user asked for')
  const { messages } = await getJson(`/api/sessions/${id}/messages`, cookie)
  expect(messages.map((message: MessageDTO) => message.content).filter(Boolean)).toEqual([
    'Time to check the release notes.',
  ])
  const after = (await getJson('/api/schedules', cookie)).schedules[0] as ScheduleDTO
  expect(after.runCount).toBe(1)
  expect(after.nextRunAt).toBeGreaterThan(Date.now())
})

test('schedules pause, resume, run now, and are deleted with their chat', async () => {
  const cookie = await pair()
  const id = await newSession(cookie)
  const schedule = (
    await readJson(await post(`/api/sessions/${id}/schedules`, { note: 'Hourly CI', everyMinutes: 60 }, cookie))
  ).schedule as ScheduleDTO

  const paused = await readJson(await patch(`/api/schedules/${schedule.id}`, { enabled: false }, cookie))
  expect(paused.schedule).toMatchObject({ enabled: false, nextRunAt: null })
  expect((await post(`/api/schedules/${schedule.id}/run`, {}, cookie)).status).toBe(409)
  const resumed = (await readJson(await patch(`/api/schedules/${schedule.id}`, { enabled: true }, cookie)))
    .schedule as ScheduleDTO
  expect(resumed.enabled).toBe(true)

  faux.setResponses([decide(false, 'Nothing new.')])
  const ran = await post(`/api/schedules/${schedule.id}/run`, {}, cookie)
  expect(ran.status).toBe(202)
  const result = await readJson(ran)
  expect(result.event.payload.runNow).toBe(true)
  expect(result.schedule.nextRunAt).toBe(resumed.nextRunAt)
  await desk.waker.idle()
  expect((await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes[0].status).toBe('silent')

  expect((await patch(`/api/schedules/${schedule.id}`, {}, cookie)).status).toBe(400)
  expect((await patch('/api/schedules/sched_missing', { enabled: true }, cookie)).status).toBe(404)
  expect((await post('/api/schedules/sched_missing/run', {}, cookie)).status).toBe(404)

  const other = (await readJson(await post(`/api/sessions/${id}/schedules`, { note: 'Later', inMinutes: 90 }, cookie)))
    .schedule
  expect((await request(`/api/schedules/${other.id}`, 'DELETE', cookie)).status).toBe(200)
  expect((await request(`/api/schedules/${other.id}`, 'DELETE', cookie)).status).toBe(404)
  expect((await request(`/api/sessions/${id}`, 'DELETE', cookie)).status).toBe(200)
  expect((await getJson('/api/schedules', cookie)).schedules).toEqual([])
})

test('the agent sets schedules with its tool in a user turn, but a wake turn cannot add or cancel any', async () => {
  let toolResult = ''
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('list_schedules', {})], { stopReason: 'toolUse' }),
    (context) => {
      toolResult = JSON.stringify(context.messages.at(-1))
      return fauxAssistantMessage(
        [fauxToolCall('create_schedule', { note: 'Ask how the demo went', dailyAt: '17:00', days: ['fri'] })],
        { stopReason: 'toolUse' },
      )
    },
    fauxAssistantMessage('I will check in every Friday at 17:00.'),
  ])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/messages`, { content: 'Check in with me every Friday at 5pm', model: MODEL }, cookie)
  await waitFor(async () => (await getJson('/api/sessions', cookie)).sessions[0].status === 'settled')

  expect(toolResult).toContain('Now: ')
  expect(toolResult).toContain('No schedules in this chat.')
  const [schedule] = (await getJson(`/api/sessions/${id}/schedules`, cookie)).schedules as ScheduleDTO[]
  expect(schedule).toMatchObject({
    note: 'Ask how the demo went',
    createdBy: 'model',
    spec: { kind: 'daily', time: '17:00', days: [5] },
  })
  const tools = (await getJson(`/api/sessions/${id}/messages`, cookie)).messages.filter(
    (message: MessageDTO) => message.role === 'tool',
  )
  expect(tools.map((tool: MessageDTO) => [tool.toolName, tool.toolStatus])).toEqual([
    ['list_schedules', 'done'],
    ['create_schedule', 'done'],
  ])
  expect(tools[1].content).toContain(`Scheduled ${schedule.id}`)

  // A second chat cannot cancel this chat's schedule, or learn that it exists.
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('cancel_schedule', { id: schedule.id })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Could not.'),
  ])
  const other = await newSession(cookie)
  await post(`/api/sessions/${other}/messages`, { content: 'Cancel it', model: MODEL }, cookie)
  await waitFor(async () =>
    (await getJson('/api/sessions', cookie)).sessions.every(
      (session: { status: string }) => session.status === 'settled',
    ),
  )
  const refused = (await getJson(`/api/sessions/${other}/messages`, cookie)).messages.find(
    (message: MessageDTO) => message.role === 'tool',
  )
  expect(refused).toMatchObject({ toolName: 'cancel_schedule', toolStatus: 'error' })
  expect(refused.content).toContain('No schedule')

  // Woken by the schedule, the agent tries to set up more wake-ups and to cancel this one.
  faux.setResponses([
    decide(true, 'Friday check-in.'),
    fauxAssistantMessage(
      [
        fauxToolCall('create_schedule', { note: 'Ask again', inMinutes: 15 }),
        fauxToolCall('cancel_schedule', { id: schedule.id }),
      ],
      { stopReason: 'toolUse' },
    ),
    say('How did the demo go?'),
  ])
  expect((await post(`/api/schedules/${schedule.id}/run`, {}, cookie)).status).toBe(202)
  await desk.waker.idle()
  const all = (await getJson('/api/schedules', cookie)).schedules as ScheduleDTO[]
  expect(all.map((item) => item.id)).toEqual([schedule.id])
  const wakeTools = (await getJson(`/api/sessions/${id}/messages`, cookie)).messages
    .filter((message: MessageDTO) => message.role === 'tool')
    .slice(2)
  expect(wakeTools.map((tool: MessageDTO) => [tool.toolName, tool.toolStatus])).toEqual([
    ['create_schedule', 'denied'],
    ['cancel_schedule', 'denied'],
  ])
  expect((await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes[0].status).toBe('notified')
})

test('a run missed while the server was off fires once at startup', async () => {
  const cookie = await pair()
  const id = await newSession(cookie)
  const schedule = (
    await readJson(await post(`/api/sessions/${id}/schedules`, { note: 'Morning', dailyAt: '08:00' }, cookie))
  ).schedule as ScheduleDTO
  await desk.close()
  // Two days of runs went by while the desk was down.
  const db = openDatabase(join(dir, 'data'), join(dir, 'workspace'))
  db.query('UPDATE wake_schedules SET next_run_at = ? WHERE id = ?').run(Date.now() - 2 * 24 * 60 * 60_000, schedule.id)
  db.close()
  faux.setResponses([decide(false, 'Too late to matter.')])
  desk = open()
  await desk.waker.idle()
  const wakes = (await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes as WakeEventDTO[]
  expect(wakes).toHaveLength(1)
  const { lateMinutes } = wakes[0].payload as { lateMinutes: number }
  expect(lateMinutes).toBeGreaterThanOrEqual(2 * 24 * 60 - 1)
  const after = (await getJson('/api/schedules', cookie)).schedules[0] as ScheduleDTO
  expect(after.runCount).toBe(1)
  expect(after.nextRunAt).toBeGreaterThan(Date.now())
})

async function pair() {
  let response = await post('/auth/register', {
    email: 'owner@example.com',
    password: 'correct-horse-battery',
    label: 'Test browser',
  })
  if (response.status === 403) {
    response = await post('/auth/login', {
      email: 'owner@example.com',
      password: 'correct-horse-battery',
      label: 'Test browser',
    })
  }
  expect(response.ok).toBe(true)
  const raw = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? ''
  return raw.split(';')[0] ?? ''
}

async function newSession(cookie: string): Promise<string> {
  const { projects } = await getJson('/api/projects', cookie)
  return (await readJson(await post('/api/sessions', { projectId: projects[0].id }, cookie))).session.id as string
}

function request(path: string, method: string, cookie: string, body?: unknown) {
  const headers = new Headers({ cookie })
  if (body !== undefined) headers.set('content-type', 'application/json')
  return desk.app.request(
    path,
    { method, headers, body: body === undefined ? undefined : JSON.stringify(body) },
    { requestIP: () => ({ address: LOCAL }) },
  )
}

const post = (path: string, body: unknown, cookie = '') => request(path, 'POST', cookie, body)
const patch = (path: string, body: unknown, cookie: string) => request(path, 'PATCH', cookie, body)

async function getJson(path: string, cookie: string) {
  const response = await request(path, 'GET', cookie)
  expect(response.status).toBe(200)
  return readJson(response)
}

function readJson(response: Response): Promise<any> {
  return response.json() as Promise<any>
}

async function waitFor(check: () => Promise<boolean>) {
  const started = Date.now()
  while (!(await check())) {
    if (Date.now() - started > 8_000) throw new Error('condition not reached')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
