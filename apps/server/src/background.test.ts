import { afterEach, beforeEach, expect, test } from 'bun:test'
import { createDecipheriv, createECDH, createHmac, createPublicKey, hkdfSync, randomBytes, verify } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type FauxProviderHandle } from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from './app.ts'
import { plainPreview } from './push/push.ts'
import { openDatabase } from './db/database.ts'
import { encryptPayload } from './push/push.ts'
import { enqueueWake } from './wake/wake-store.ts'
import { failWrites } from './fixtures/busy-db.ts'
import type { MessageDTO, SessionDTO, TaskDTO, WakeActivityDTO, WakeEventDTO, WebhookDTO } from './types.ts'

const MODEL = 'faux/faux-1'
const LOCAL = '127.0.0.1'
const PHONE = '192.168.1.23'

let desk: ReturnType<typeof createApp>
let dir: string
let workspace: string
let faux: FauxProviderHandle
let runtime: ModelRuntime

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-bg-'))
  workspace = join(dir, 'workspace')
  mkdirSync(workspace)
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
    defaultWorkspace: workspace,
    modelRuntime: runtime,
    agentDir: join(dir, 'pi-agent'),
    extraModels: faux.models,
    onAdminCode() {},
  })
}

const decide = (notify: boolean, reason: string) =>
  fauxAssistantMessage([fauxToolCall('decide', { notify, reason })], { stopReason: 'toolUse' })
/** The final message of a reply: the turn ends with it. */
const say = (text: string) =>
  fauxAssistantMessage([fauxToolCall('send_message', { text, last: true })], { stopReason: 'toolUse' })
const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) =>
  fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: 'toolUse' })

// ---------------------------------------------------------------------------------------------
// Where a message came from

test('rows a wake turn writes say which event they answer; the chat is marked as having spoken up', async () => {
  faux.setResponses([decide(true, 'Asked for.'), call('bash', { command: 'true' }), say('The deploy finished.')])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/wake`, { summary: 'Deploy 9 finished' }, cookie)
  await desk.waker.idle()

  const { messages } = await getJson(`/api/sessions/${id}/messages`, cookie)
  const said = messages.find((message: MessageDTO) => message.content === 'The deploy finished.')
  const tool = messages.find((message: MessageDTO) => message.role === 'tool')
  const [wake] = (await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes as WakeEventDTO[]
  const tag = { batchId: wake.batchId, source: 'manual', summary: 'Deploy 9 finished', count: 1 }
  expect(said.wake).toEqual(tag)
  expect(tool.wake).toEqual(tag)
  const session = (await getJson('/api/sessions', cookie)).sessions[0] as SessionDTO
  expect(session.lastWakeAt).toBeGreaterThan(0)
  expect(session.runKind).toBeNull()

  const activity = (await getJson('/api/wakes', cookie)).wakes as WakeActivityDTO[]
  expect(activity[0]).toMatchObject({ id: wake.id, status: 'notified', sessionTitle: 'New chat' })

  // A turn the user started carries no tag.
  faux.setResponses([fauxAssistantMessage('Hi.')])
  await post(`/api/sessions/${id}/messages`, { content: 'Hello', model: MODEL }, cookie)
  await waitForSettled(id, cookie)
  const reply = (await getJson(`/api/sessions/${id}/messages`, cookie)).messages.find(
    (message: MessageDTO) => message.content === 'Hi.',
  )
  expect(reply.wake).toBeUndefined()
})

test('a message sent during a wake turn waits for it, then goes below what the turn wrote', async () => {
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  let entered = () => {}
  const inside = new Promise<void>((resolve) => (entered = resolve))
  faux.setResponses([
    decide(true, 'Worth it.'),
    async () => {
      entered()
      await released
      return say('From the background.')
    },
    fauxAssistantMessage('Answer to you.'),
    fauxAssistantMessage('Answer to the second.'),
    fauxAssistantMessage('Answer to the second.'),
    fauxAssistantMessage('Answer to the second.'),
  ])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/wake`, { summary: 'Something happened' }, cookie)
  await inside
  const working = (await getJson('/api/sessions', cookie)).sessions[0] as SessionDTO
  expect(working).toMatchObject({ status: 'working', runKind: 'wake' })

  const sent = await post(`/api/sessions/${id}/messages`, { content: 'What is going on?', model: MODEL }, cookie)
  expect(sent.status).toBe(202)
  const body = await readJson(sent)
  expect(body.queued).toBe(true)
  expect(body.userMessage.status).toBe('pending')
  // A second message while a background turn runs is taken too, not refused (docs/plan/lody-m1.md, L1).
  const second = await post(`/api/sessions/${id}/messages`, { content: 'And again', model: MODEL }, cookie)
  expect(second.status).toBe(202)
  expect((await readJson(second)).queued).toBe(true)
  expect((await post(`/api/sessions/${id}/compact`, { model: MODEL }, cookie)).status).toBe(409)

  release()
  await desk.waker.idle()
  await waitFor(async () => {
    const { messages } = await getJson(`/api/sessions/${id}/messages`, cookie)
    return messages.some((message: MessageDTO) => message.content === 'Answer to the second.')
  })
  await waitForSettled(id, cookie)
  const { messages } = await getJson(`/api/sessions/${id}/messages`, cookie)
  const said = messages
    .filter((message: MessageDTO) => message.role === 'user')
    .map((message: MessageDTO) => [message.content, message.status] as const)
  expect(said).toEqual([
    ['What is going on?', 'complete'],
    ['And again', 'complete'],
  ])
  // The background turn's answer comes first, then the answers to the two messages.
  const firstAnswer = messages.findIndex((message: MessageDTO) => message.content === 'From the background.')
  const firstQuestion = messages.findIndex((message: MessageDTO) => message.content === 'What is going on?')
  expect(firstAnswer).toBeGreaterThanOrEqual(0)
  expect(firstQuestion).toBeGreaterThan(firstAnswer)
})

// ---------------------------------------------------------------------------------------------
// Urgent events

test('an urgent event goes out during quiet hours; the ordinary one next to it waits', async () => {
  const cookie = await pair()
  const now = Date.now()
  const clock = (ms: number) => new Date(ms).toISOString().slice(11, 16)
  await put(
    '/api/wake-policy',
    { timeZone: 'UTC', quietHours: { start: clock(now - 60_000), end: clock(now + 2 * 60 * 60_000) } },
    cookie,
  )
  const id = await newSession(cookie)
  // Stored together, so they are claimed as one batch.
  const ordinary = enqueueWake(desk.db, { sessionId: id, source: 'manual', summary: 'Nightly report' }, now).event
  const urgent = enqueueWake(
    desk.db,
    { sessionId: id, source: 'manual', summary: 'Production is down', urgent: true },
    now,
  ).event
  let judged = ''
  faux.setResponses([
    (context) => {
      judged = JSON.stringify(context)
      return decide(true, 'Outage.')
    },
    say('Production is down.'),
  ])
  desk.waker.wakeUp(id)
  await desk.waker.idle()
  const byId = new Map(
    ((await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes as WakeEventDTO[]).map((wake) => [wake.id, wake]),
  )
  expect(byId.get(urgent.id)).toMatchObject({ status: 'notified', urgent: true })
  expect(byId.get(ordinary.id)).toMatchObject({ status: 'pending', hold: 'quiet-hours', urgent: false })
  expect(judged).toContain('Production is down')
  expect(judged).not.toContain('Nightly report')
  expect((await post(`/api/sessions/${id}/wake`, { summary: 'x', urgent: 'yes' }, cookie)).status).toBe(400)
})

// ---------------------------------------------------------------------------------------------
// Webhooks

test('webhooks need an admin code off this machine, and show their secret once', async () => {
  const cookie = await pair()
  const id = await newSession(cookie)
  // Another device creates one directly: codes are only for binding a terminal.
  expect((await post('/api/webhooks', { sessionId: id, name: 'From the phone' }, cookie, PHONE)).status).toBe(201)
  expect((await post('/api/webhooks', { sessionId: 'sess_missing', name: 'CI' }, cookie)).status).toBe(400)
  expect((await post('/api/webhooks', { sessionId: id, name: '' }, cookie)).status).toBe(400)
  const created = await post('/api/webhooks', { sessionId: id, name: 'CI' }, cookie)
  expect(created.status).toBe(201)
  const { webhook, secret } = await readJson(created)
  expect(secret.length).toBeGreaterThan(20)
  expect(webhook).toMatchObject({
    name: 'CI',
    sessionId: id,
    path: `/api/hooks/${webhook.id}`,
    secretHint: secret.slice(-4),
  })
  const listed = JSON.stringify(await getJson('/api/webhooks', cookie))
  expect(listed).not.toContain(secret)
})

test('a signed delivery becomes a wake event; bad signatures, repeats, switched-off hooks and floods do not', async () => {
  const cookie = await pair()
  const id = await newSession(cookie)
  const { webhook, secret } = await readJson(
    await post('/api/webhooks', { sessionId: id, name: 'GitHub', urgent: true }, cookie),
  )
  const hook = webhook as WebhookDTO
  const body = JSON.stringify({
    action: 'completed',
    repository: { full_name: 'acme/app' },
    workflow_run: { conclusion: 'failure' },
  })
  const signed = (value: string, extra: Record<string, string> = {}) => ({
    'x-hub-signature-256': `sha256=${createHmac('sha256', secret).update(value).digest('hex')}`,
    'x-github-event': 'workflow_run',
    ...extra,
  })

  let judged = ''
  faux.setResponses([
    (context) => {
      judged = JSON.stringify(context)
      return decide(false, 'Noted.')
    },
  ])
  expect((await deliver(hook.path, body, {})).status).toBe(401)
  expect((await deliver(hook.path, body, { 'x-hub-signature-256': 'sha256=00' })).status).toBe(401)
  expect((await deliver('/api/hooks/hook_missing', body, signed(body))).status).toBe(401)
  const first = await deliver(hook.path, body, signed(body, { 'x-github-delivery': 'd-1' }))
  expect(first.status).toBe(202)
  const again = await deliver(hook.path, body, signed(body, { 'x-github-delivery': 'd-1' }))
  expect(again.status).toBe(200)
  expect((await readJson(again)).duplicate).toBe(true)
  await desk.waker.idle()

  const [wake] = (await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes as WakeEventDTO[]
  expect(wake).toMatchObject({
    source: 'webhook',
    summary: 'GitHub: GitHub workflow_run completed in acme/app',
    urgent: true,
    status: 'silent',
  })
  expect(judged).toContain('failure')
  // Both deliveries count, the repeat included.
  expect((await getJson('/api/webhooks', cookie)).webhooks[0]).toMatchObject({ useCount: 2 })

  // A plain bearer secret works too; the summary comes from the body.
  faux.setResponses([decide(false, 'Fine.')])
  const plain = await deliver(hook.path, JSON.stringify({ title: 'Backup done' }), {
    authorization: `Bearer ${secret}`,
  })
  expect(plain.status).toBe(202)
  await desk.waker.idle()
  expect(((await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes as WakeEventDTO[])[0].summary).toBe(
    'GitHub: Backup done',
  )

  expect((await deliver(hook.path, 'x'.repeat(70 * 1024), { authorization: `Bearer ${secret}` })).status).toBe(413)

  for (let i = 0; i < 60; i++) {
    enqueueWake(
      desk.db,
      { sessionId: id, source: 'webhook', summary: 'flood', dedupeKey: `hook:${hook.id}:flood-${i}` },
      Date.now(),
    )
  }
  desk.db.query(`UPDATE wake_events SET status = 'cancelled' WHERE summary = 'flood'`).run()
  expect((await deliver(hook.path, '{"title":"one more"}', { authorization: `Bearer ${secret}` })).status).toBe(429)

  expect((await patch(`/api/webhooks/${hook.id}`, { enabled: false }, cookie)).status).toBe(200)
  expect((await deliver(hook.path, '{}', { authorization: `Bearer ${secret}` })).status).toBe(401)
  expect((await request(`/api/webhooks/${hook.id}`, 'DELETE', cookie)).status).toBe(200)
  expect((await getJson('/api/webhooks', cookie)).webhooks).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// Background tasks

test('an approved background task runs, and its result wakes the chat', async () => {
  let woke = ''
  faux.setResponses([
    call('start_background_task', {
      command: 'echo building; echo broken >&2; exit 3',
      note: 'Tell the user how the build went',
    }),
    fauxAssistantMessage('It is running; I will tell you when it ends.'),
    decide(true, 'They are waiting on the build.'),
    (context) => {
      woke = JSON.stringify(context.messages.at(-1))
      return say('The build failed with exit code 3: "broken".')
    },
  ])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/messages`, { content: 'Run the build in the background', model: MODEL }, cookie)
  const pending = await waitForMessage(id, cookie, (message) => message.toolStatus === 'pending')
  expect(pending.toolName).toBe('start_background_task')
  expect((await getJson('/api/tasks', cookie)).tasks).toEqual([])
  await post(`/api/tool-calls/${pending.id}/decision`, { decision: 'approve' }, cookie)
  await waitForSettled(id, cookie)
  await desk.tasks.idle()
  await waitFor(async () => (await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes[0]?.status === 'notified')

  const [task] = (await getJson('/api/tasks', cookie)).tasks as TaskDTO[]
  expect(task).toMatchObject({ status: 'failed', exitCode: 3, origin: 'agent', sessionId: id })
  expect(task.output).toContain('building')
  expect(task.output).toContain('broken')
  const [wake] = (await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes as WakeEventDTO[]
  expect(wake).toMatchObject({ source: 'task', summary: 'Tell the user how the build went' })
  expect(wake.payload).toMatchObject({
    taskId: task.id,
    exitCode: 3,
    status: 'failed',
    result: 'The command failed with exit code 3.',
  })
  expect(woke).toContain('exit code')
  const said = (await getJson(`/api/sessions/${id}/messages`, cookie)).messages.find((message: MessageDTO) =>
    message.content.startsWith('The build failed'),
  )
  expect(said.wake.source).toBe('task')
})

test('a denied task never runs; a wake turn cannot start one', async () => {
  faux.setResponses([
    call('start_background_task', { command: 'touch denied-marker', note: 'x' }),
    fauxAssistantMessage('OK.'),
  ])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/messages`, { content: 'Run it', model: MODEL }, cookie)
  const pending = await waitForMessage(id, cookie, (message) => message.toolStatus === 'pending')
  await post(`/api/tool-calls/${pending.id}/decision`, { decision: 'deny' }, cookie)
  await waitForSettled(id, cookie)
  expect((await getJson('/api/tasks', cookie)).tasks).toEqual([])

  faux.setResponses([
    decide(true, 'x'),
    call('start_background_task', { command: 'touch wake-marker', note: 'x' }),
    say('I would rerun it.'),
  ])
  await post(`/api/sessions/${id}/wake`, { summary: 'Rerun?' }, cookie)
  await desk.waker.idle()
  expect((await getJson('/api/tasks', cookie)).tasks).toEqual([])
  const tools = (await getJson(`/api/sessions/${id}/messages`, cookie)).messages.filter(
    (message: MessageDTO) => message.role === 'tool',
  )
  expect(tools.at(-1)).toMatchObject({ toolName: 'start_background_task', toolStatus: 'denied' })
})

test('tasks time out, can be cancelled without a wake, and are reported as interrupted after a restart', async () => {
  const cookie = await pair()
  const id = await newSession(cookie)
  faux.setResponses([decide(false, 'Timed out, noted.')])
  const slow = desk.tasks.start({
    sessionId: id,
    command: 'sleep 10',
    note: 'Slow job',
    origin: 'agent',
    timeoutMs: 200,
  }) as TaskDTO
  await desk.tasks.idle()
  await desk.waker.idle()
  expect((await getJson('/api/tasks', cookie)).tasks.find((task: TaskDTO) => task.id === slow.id).status).toBe(
    'timed_out',
  )
  let wakes = (await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes as WakeEventDTO[]
  expect(wakes[0]).toMatchObject({
    summary: 'Slow job',
    payload: { status: 'timed_out', result: 'The command was stopped after 0 minutes.' },
  })

  const cancel = desk.tasks.start({
    sessionId: id,
    command: 'sleep 10',
    note: 'Cancel me',
    origin: 'agent',
    timeoutMs: 60_000,
  }) as TaskDTO
  await waitFor(async () =>
    (await getJson('/api/tasks', cookie)).tasks.some(
      (task: TaskDTO) => task.id === cancel.id && task.status === 'running',
    ),
  )
  expect((await post(`/api/tasks/${cancel.id}/cancel`, {}, cookie)).status).toBe(200)
  await desk.tasks.idle()
  expect((await post(`/api/tasks/${cancel.id}/cancel`, {}, cookie)).status).toBe(409)
  expect((await getJson('/api/tasks', cookie)).tasks.find((task: TaskDTO) => task.id === cancel.id).status).toBe(
    'cancelled',
  )
  wakes = (await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes
  expect(wakes).toHaveLength(1)

  const cut = desk.tasks.start({
    sessionId: id,
    command: 'sleep 10',
    note: 'Long deploy',
    origin: 'agent',
    timeoutMs: 60_000,
  }) as TaskDTO
  await waitFor(async () =>
    (await getJson('/api/tasks', cookie)).tasks.some(
      (task: TaskDTO) => task.id === cut.id && task.status === 'running',
    ),
  )
  await desk.close()
  // And one the previous process never got to record (it crashed).
  const db = openDatabase(join(dir, 'data'), workspace)
  db.query(
    `INSERT INTO tasks (id, session_id, command, note, origin, status, timeout_ms, created_at, started_at)
     VALUES ('task_crashed', ?, 'true', 'Crashed job', 'agent', 'running', 60000, 1, 1)`,
  ).run(id)
  db.close()
  faux.setResponses([decide(false, 'Interrupted, noted.')])
  desk = open()
  const interruptedWakes = async () =>
    ((await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes as WakeEventDTO[]).filter(
      (wake) => (wake.payload as { status?: string } | null)?.status === 'interrupted',
    )
  await waitFor(async () => {
    const list = await interruptedWakes()
    return list.length === 2 && list.every((wake) => wake.status === 'silent')
  })
  const all = (await getJson('/api/tasks', cookie)).tasks as TaskDTO[]
  expect(all.find((task) => task.id === cut.id)?.status).toBe('interrupted')
  expect(all.find((task) => task.id === 'task_crashed')?.status).toBe('interrupted')
  const interrupted = await interruptedWakes()
  expect(interrupted.map((wake) => wake.summary).sort()).toEqual(['Crashed job', 'Long deploy'])
  expect((interrupted[0].payload as { result: string }).result).toBe(
    'The command was interrupted because the desk server stopped.',
  )
})

test('a task whose end cannot be recorded leaves the runner working', async () => {
  const errors: unknown[] = []
  const onError = (reason: unknown) => errors.push(reason)
  process.on('unhandledRejection', onError)
  process.on('uncaughtException', onError)
  try {
    const cookie = await pair()
    const id = await newSession(cookie)
    faux.setResponses([decide(false, 'Fine.')])
    const locked = failWrites(desk.db, /^UPDATE tasks SET status = \?, exit_code = \?/, { times: 1 })
    const first = desk.tasks.start({
      sessionId: id,
      command: 'true',
      note: 'First',
      origin: 'agent',
      timeoutMs: 60_000,
    }) as TaskDTO
    await desk.tasks.idle()
    expect(locked.failed).toBe(1)
    locked.restore()
    // Left as it was; the next start reports it as interrupted.
    expect((await getJson('/api/tasks', cookie)).tasks.find((task: TaskDTO) => task.id === first.id).status).toBe(
      'running',
    )

    const second = desk.tasks.start({
      sessionId: id,
      command: 'true',
      note: 'Second',
      origin: 'agent',
      timeoutMs: 60_000,
    }) as TaskDTO
    await desk.tasks.idle()
    await desk.waker.idle()
    expect((await getJson('/api/tasks', cookie)).tasks.find((task: TaskDTO) => task.id === second.id).status).toBe(
      'done',
    )
    expect(errors).toEqual([])
  } finally {
    process.off('unhandledRejection', onError)
    process.off('uncaughtException', onError)
  }
})

test('a locked database while a schedule fires retries it instead of pausing it', async () => {
  const cookie = await pair()
  const id = await newSession(cookie)
  faux.setResponses([decide(false, 'Nothing to say.')])
  const created = await post(`/api/sessions/${id}/schedules`, { note: 'Check in', inMinutes: 30 }, cookie)
  expect(created.status).toBe(201)
  const schedule = (await readJson(created)).schedule as { id: string }
  desk.db.query('UPDATE wake_schedules SET next_run_at = ? WHERE id = ?').run(Date.now() - 1000, schedule.id)
  const locked = failWrites(desk.db, /wake_events/, { times: 1, when: () => true })
  desk.scheduler.check()
  expect(locked.failed).toBe(1)
  locked.restore()
  const listed = (await getJson(`/api/sessions/${id}/schedules`, cookie)).schedules as {
    id: string
    enabled: boolean
  }[]
  expect(listed.find((item) => item.id === schedule.id)?.enabled).toBe(true)
  // The retry fires it.
  desk.scheduler.check()
  const wakes = (await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes as WakeEventDTO[]
  expect(wakes.map((wake) => wake.summary)).toEqual(['Check in'])
})

test('a scheduled check needs approval, runs its command, and stays quiet when nothing is wrong', async () => {
  faux.setResponses([
    call('create_schedule', {
      note: 'Tell me only if the nightly build is red',
      dailyAt: '07:00',
      command: 'echo all green',
    }),
    fauxAssistantMessage('I will check every morning.'),
  ])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/messages`, { content: 'Check the nightly build each morning', model: MODEL }, cookie)
  const pending = await waitForMessage(id, cookie, (message) => message.toolStatus === 'pending')
  expect(pending.toolName).toBe('create_schedule')
  expect((await getJson('/api/schedules', cookie)).schedules).toEqual([])
  await post(`/api/tool-calls/${pending.id}/decision`, { decision: 'approve' }, cookie)
  await waitForSettled(id, cookie)
  const [schedule] = (await getJson('/api/schedules', cookie)).schedules
  expect(schedule).toMatchObject({ command: 'echo all green', createdBy: 'model' })

  let judged = ''
  faux.setResponses([
    (context) => {
      judged = JSON.stringify(context)
      return decide(false, 'All green.')
    },
  ])
  desk.db.query('UPDATE wake_schedules SET next_run_at = ? WHERE id = ?').run(Date.now() - 1000, schedule.id)
  desk.scheduler.check()
  await desk.tasks.idle()
  await waitFor(async () => (await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes[0]?.status === 'silent')
  const [task] = (await getJson('/api/tasks', cookie)).tasks as TaskDTO[]
  expect(task).toMatchObject({ origin: 'schedule', scheduleId: schedule.id, status: 'done', exitCode: 0 })
  expect(judged).toContain('all green')
  expect(judged).toContain('scheduledCheck')

  // Muted: the check does not even run.
  await patch(`/api/sessions/${id}`, { wakeEnabled: false }, cookie)
  desk.db.query('UPDATE wake_schedules SET next_run_at = ? WHERE id = ?').run(Date.now() - 1000, schedule.id)
  desk.scheduler.check()
  await desk.tasks.idle()
  expect((await getJson('/api/tasks', cookie)).tasks).toHaveLength(1)
  expect(((await getJson('/api/schedules', cookie)).schedules[0].nextRunAt as number) > Date.now()).toBe(true)

  expect(
    (await post(`/api/sessions/${id}/schedules`, { note: 'x', everyMinutes: 60, command: 'true' }, cookie)).status,
  ).toBe(400)
})

test('deleting a chat stops its running tasks', async () => {
  const cookie = await pair()
  const id = await newSession(cookie)
  const task = desk.tasks.start({
    sessionId: id,
    command: 'sleep 10',
    note: 'x',
    origin: 'agent',
    timeoutMs: 60_000,
  }) as TaskDTO
  await waitFor(async () =>
    (await getJson('/api/tasks', cookie)).tasks.some(
      (item: TaskDTO) => item.id === task.id && item.status === 'running',
    ),
  )
  expect((await request(`/api/sessions/${id}`, 'DELETE', cookie)).status).toBe(200)
  await desk.tasks.idle()
  expect((await getJson('/api/tasks', cookie)).tasks).toEqual([])
})

// ---------------------------------------------------------------------------------------------
// Push

test('push payloads decrypt with the subscription keys (RFC 8291)', () => {
  const browser = createECDH('prime256v1')
  browser.generateKeys()
  const auth = randomBytes(16)
  const sealed = encryptPayload(
    Buffer.from('{"title":"hi"}'),
    browser.getPublicKey().toString('base64url'),
    auth.toString('base64url'),
  )
  expect(decrypt(sealed, browser, auth)).toBe('{"title":"hi"}')
  expect(plainPreview('**Build** [failed](http://x): `exit 3`')).toBe('Build failed: exit 3')
})

test('a device subscribes, gets an encrypted, signed notification when a chat speaks up, and is dropped when gone', async () => {
  const received: { headers: Headers; body: Buffer; path: string }[] = []
  let status = 201
  const service = Bun.serve({
    port: 0,
    hostname: '127.0.0.1',
    async fetch(req) {
      received.push({
        headers: req.headers,
        body: Buffer.from(await req.arrayBuffer()),
        path: new URL(req.url).pathname,
      })
      return new Response(null, { status })
    },
  })
  try {
    const cookie = await pair()
    const { publicKey, endpoints } = await getJson('/api/push', cookie)
    expect(endpoints).toEqual([])
    const browser = createECDH('prime256v1')
    browser.generateKeys()
    const auth = randomBytes(16)
    const subscription = {
      endpoint: `http://127.0.0.1:${service.port}/push/abc`,
      keys: { p256dh: browser.getPublicKey().toString('base64url'), auth: auth.toString('base64url') },
    }
    expect(
      (await post('/api/push/subscription', { ...subscription, endpoint: 'http://example.com/x' }, cookie)).status,
    ).toBe(400)
    expect(
      (await post('/api/push/subscription', { ...subscription, keys: { p256dh: 'abc', auth: 'x' } }, cookie)).status,
    ).toBe(400)
    expect((await post('/api/push/subscription', subscription, cookie)).status).toBe(201)
    expect((await getJson('/api/push', cookie)).endpoints).toEqual([subscription.endpoint])

    expect((await post('/api/push/test', {}, cookie)).status).toBe(200)
    expect(received).toHaveLength(1)
    const first = received[0]
    expect(first.headers.get('content-encoding')).toBe('aes128gcm')
    expect(first.headers.get('ttl')).toBe('86400')
    expect(JSON.parse(decrypt(first.body, browser, auth))).toMatchObject({ title: 'Agent Desk', tag: 'test' })
    checkVapid(first.headers.get('authorization') ?? '', publicKey, `http://127.0.0.1:${service.port}`)

    faux.setResponses([decide(true, 'x'), say('**Deploy 12** is live.')])
    const id = await newSession(cookie)
    await post(`/api/sessions/${id}/wake`, { summary: 'Deploy 12' }, cookie)
    await desk.waker.idle()
    await waitFor(async () => received.length === 2)
    expect(JSON.parse(decrypt(received[1].body, browser, auth))).toEqual({
      // A wake turn speaking up is its own kind, and every notification for a chat shares one tag so
      // a newer one replaces the older (docs/plan/lody-m1.md, L2).
      kind: 'wake',
      title: 'New chat',
      body: 'Deploy 12 is live.',
      sessionId: id,
      tag: `session:${id}`,
    })

    // A device narrows what it is told (docs/plan/lody-m1.md, L2), and only its own subscription.
    expect(
      (
        await put(
          '/api/push/subscription/events',
          { endpoint: 'http://127.0.0.1:1/nope', events: ['finished'] },
          cookie,
        )
      ).status,
    ).toBe(400)
    expect(
      (await put('/api/push/subscription/events', { endpoint: subscription.endpoint, events: ['approval'] }, cookie))
        .status,
    ).toBe(200)
    expect((await getJson('/api/push', cookie)).subscriptions).toEqual([
      { endpoint: subscription.endpoint, events: ['approval'] },
    ])
    // A kind the desk does not send is refused rather than stored, so a typo cannot silence a device.
    expect(
      (await put('/api/push/subscription/events', { endpoint: subscription.endpoint, events: ['finishd'] }, cookie))
        .status,
    ).toBe(400)
    // Nothing changed: it still keeps only what it was told to.
    expect((await getJson('/api/push', cookie)).subscriptions).toEqual([
      { endpoint: subscription.endpoint, events: ['approval'] },
    ])

    // The browser unsubscribed: the push service says gone, and the desk forgets the endpoint.
    status = 410
    expect((await post('/api/push/test', {}, cookie)).status).toBe(409)
    expect((await getJson('/api/push', cookie)).endpoints).toEqual([])

    // Revoking a session drops its subscriptions.
    status = 201
    await post('/api/push/subscription', subscription, cookie)
    const me = (await getJson('/api/me', cookie)).session.id
    const { revokeAuthSession } = await import('./auth/account-store.ts')
    revokeAuthSession(desk.db, me)
    expect(desk.db.query('SELECT COUNT(*) AS n FROM push_subscriptions').get()).toEqual({ n: 0 })
  } finally {
    service.stop(true)
  }
})

// ---------------------------------------------------------------------------------------------
// Helpers

function decrypt(sealed: Buffer, browser: ReturnType<typeof createECDH>, auth: Buffer) {
  const salt = sealed.subarray(0, 16)
  const idLength = sealed[20]
  const serverPublic = sealed.subarray(21, 21 + idLength)
  const ciphertext = sealed.subarray(21 + idLength)
  const shared = browser.computeSecret(serverPublic)
  const keyInfo = Buffer.concat([Buffer.from('WebPush: info\0'), browser.getPublicKey(), serverPublic])
  const ikm = Buffer.from(hkdfSync('sha256', shared, auth, keyInfo, 32))
  const key = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: aes128gcm\0'), 16))
  const nonce = Buffer.from(hkdfSync('sha256', ikm, salt, Buffer.from('Content-Encoding: nonce\0'), 12))
  const decipher = createDecipheriv('aes-128-gcm', key, nonce)
  decipher.setAuthTag(ciphertext.subarray(-16))
  const plain = Buffer.concat([decipher.update(ciphertext.subarray(0, -16)), decipher.final()])
  let end = plain.length - 1
  while (plain[end] === 0) end--
  expect(plain[end]).toBe(2)
  return plain.subarray(0, end).toString('utf8')
}

function checkVapid(header: string, publicKey: string, audience: string) {
  const match = /^vapid t=([^,]+), k=(.+)$/.exec(header)
  expect(match).not.toBeNull()
  const [token, key] = [match![1], match![2]]
  expect(key).toBe(publicKey)
  const [head, claims, signature] = token.split('.')
  expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({
    aud: audience,
    sub: 'mailto:agent-desk@localhost',
  })
  const raw = Buffer.from(publicKey, 'base64url')
  const verifier = createPublicKey({
    key: {
      kty: 'EC',
      crv: 'P-256',
      x: raw.subarray(1, 33).toString('base64url'),
      y: raw.subarray(33).toString('base64url'),
    },
    format: 'jwk',
  })
  expect(
    verify(
      'sha256',
      Buffer.from(`${head}.${claims}`),
      { key: verifier, dsaEncoding: 'ieee-p1363' },
      Buffer.from(signature, 'base64url'),
    ),
  ).toBe(true)
}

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

function request(
  path: string,
  method: string,
  cookie: string,
  body?: unknown,
  address = LOCAL,
  extra: Record<string, string> = {},
) {
  const headers = new Headers(extra)
  if (cookie) headers.set('cookie', cookie)
  if (body !== undefined && !headers.has('content-type')) headers.set('content-type', 'application/json')
  return desk.app.request(
    path,
    { method, headers, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) },
    { requestIP: () => ({ address }) },
  )
}

const post = (path: string, body: unknown, cookie = '', address = LOCAL) => request(path, 'POST', cookie, body, address)
const patch = (path: string, body: unknown, cookie: string) => request(path, 'PATCH', cookie, body)
const put = (path: string, body: unknown, cookie: string) => request(path, 'PUT', cookie, body)
/** A delivery from outside: no cookie, a raw body. */
const deliver = (path: string, body: string, headers: Record<string, string>) =>
  request(path, 'POST', '', body, '140.82.112.1', { 'content-type': 'application/json', ...headers })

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

function waitForSettled(id: string, cookie: string) {
  return waitFor(
    async () =>
      (await getJson('/api/sessions', cookie)).sessions.find((session: SessionDTO) => session.id === id)?.status ===
      'settled',
  )
}

async function waitForMessage(
  id: string,
  cookie: string,
  predicate: (message: MessageDTO) => boolean,
): Promise<MessageDTO> {
  let found: MessageDTO | undefined
  await waitFor(async () => {
    found = (await getJson(`/api/sessions/${id}/messages`, cookie)).messages.find(predicate)
    return Boolean(found)
  })
  return found!
}
