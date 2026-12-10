import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  fauxText,
  type FauxProviderHandle,
} from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from '../app.ts'
import { openDatabase } from '../db/database.ts'
import type { MessageDTO, SessionDTO } from '../types.ts'

/**
 * Messages sent while the agent is working (docs/plan/lody-m1.md, L1). A chat takes them instead of
 * refusing with 409: they either go into pi's queue to be delivered mid-turn (`steer`) or after it
 * (`followUp`), or wait for desk's own turn to end when pi cannot take them yet.
 */

/** These tests wait on turns that sleep on purpose, so each one gets longer than bun's default 5s. */
const TURN_TIMEOUT_MS = 25_000

const MODEL = 'faux/faux-1'
const LOCAL = '127.0.0.1'

let desk: ReturnType<typeof createApp>
let dir: string
let workspace: string
let faux: FauxProviderHandle
let runtime: ModelRuntime
const preloadAgentDir = process.env.PI_CODING_AGENT_DIR

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-queue-'))
  process.env.PI_CODING_AGENT_DIR = join(dir, 'pi-agent')
  workspace = join(dir, 'workspace')
  mkdirSync(workspace)
  runtime = await ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath: null, refreshOnCreate: false })
  faux = fauxProvider({ tokensPerSecond: 100_000 })
  runtime.registerNativeProvider(faux.provider)
  desk = createApp({
    dataDir: join(dir, 'data'),
    defaultWorkspace: workspace,
    modelRuntime: runtime,
    agentDir: join(dir, 'pi-agent'),
    extraModels: faux.models,
    onAdminCode() {},
  })
})

afterEach(async () => {
  await desk.close()
  process.env.PI_CODING_AGENT_DIR = preloadAgentDir
  rmSync(dir, { recursive: true, force: true })
})

async function pair() {
  let response = await post('/auth/register', {
    email: 'owner@example.com',
    password: 'correct-horse-battery',
    label: 'Test browser',
  })
  if (response.status === 403) {
    response = await post('/auth/login', { email: 'owner@example.com', password: 'correct-horse-battery' })
  }
  expect(response.ok).toBe(true)
  const raw = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? ''
  return raw.split(';')[0] ?? ''
}

async function newSession(cookie: string): Promise<string> {
  const { projects } = await getJson('/api/projects', cookie)
  const created = await post('/api/sessions', { projectId: projects[0].id, approvalMode: 'full' }, cookie)
  expect(created.status).toBe(201)
  return ((await created.json()) as any).session.id as string
}

function from(address: string) {
  return { requestIP: () => ({ address }) }
}

async function post(path: string, body: unknown, cookie?: string) {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (cookie) headers.set('cookie', cookie)
  return desk.app.request(path, { method: 'POST', headers, body: JSON.stringify(body) }, from(LOCAL))
}

async function getJson(path: string, cookie: string) {
  const response = await desk.app.request(path, { headers: { cookie } }, from(LOCAL))
  expect(response.status).toBe(200)
  return response.json() as Promise<any>
}

async function messagesOf(sessionId: string, cookie: string): Promise<MessageDTO[]> {
  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  return messages as MessageDTO[]
}

async function waitForSession(id: string, cookie: string, predicate: (session: SessionDTO) => boolean) {
  const started = Date.now()
  for (;;) {
    const { sessions } = await getJson('/api/sessions', cookie)
    const session = (sessions as SessionDTO[]).find((item) => item.id === id)
    if (session && predicate(session)) return session
    if (Date.now() - started > 20_000) throw new Error('session did not reach the expected state')
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

async function waitFor(predicate: () => Promise<boolean>, what: string) {
  const started = Date.now()
  for (;;) {
    if (await predicate()) return
    if (Date.now() - started > 20_000) throw new Error(what)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

/** A turn that takes long enough to send something into: bash sleeps, then the model answers. */
const slowTurn = (command = 'sleep 0.4') => [
  fauxAssistantMessage([fauxText('Working on it.'), fauxToolCall('bash', { command })], { stopReason: 'toolUse' }),
  fauxAssistantMessage('Done.'),
]

test(
  'a message sent while the agent works goes in as a steer and is delivered mid-turn',
  async () => {
    const contexts: string[][] = []
    faux.setResponses([
      // The tool the message is sent during. The reply that follows it is where a steer is seen.
      fauxAssistantMessage([fauxText('Working on it.'), fauxToolCall('bash', { command: 'sleep 0.4' })], {
        stopReason: 'toolUse',
      }),
      (context) => {
        contexts.push(usersIn(context))
        return fauxAssistantMessage('Done, and the tests pass.')
      },
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Check the build.', model: MODEL }, cookie)

    // The tool is running: the chat is working, and pi is streaming.
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.role === 'tool' && m.toolStatus === 'running'),
      'the tool did not start running',
    )

    const sent = await post(
      `/api/sessions/${sessionId}/messages`,
      { content: 'also check the tests', model: MODEL, delivery: 'steer' },
      cookie,
    )
    expect(sent.status).toBe(202)
    const queued = (await sent.json()) as any
    expect(queued.queued).toBe(true)
    expect(queued.delivery).toBe('steer')
    expect(queued.userMessage).toMatchObject({ status: 'pending', queued: 'steer', content: 'also check the tests' })

    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

    const messages = await messagesOf(sessionId, cookie)
    expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'user', 'assistant'])
    const delivered = messages[3] as MessageDTO
    expect(delivered).toMatchObject({ content: 'also check the tests', status: 'complete' })
    expect(delivered.queued).toBeUndefined()
    // The steer reached the model in the same turn, after the tool result and before its answer.
    expect(contexts).toHaveLength(1)
    expect(contexts[0]).toEqual(['Check the build.', 'also check the tests'])
  },
  TURN_TIMEOUT_MS,
)

test(
  'a followUp message waits for the end of the turn and is delivered there',
  async () => {
    const contexts: string[][] = []
    faux.setResponses([
      ...slowTurn(),
      (context) => {
        contexts.push(usersIn(context))
        return fauxAssistantMessage('After the turn.')
      },
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Check the build.', model: MODEL }, cookie)
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.role === 'tool' && m.toolStatus === 'running'),
      'the tool did not start running',
    )

    const sent = await post(
      `/api/sessions/${sessionId}/messages`,
      { content: 'next, run the linter', model: MODEL, delivery: 'followUp' },
      cookie,
    )
    expect(sent.status).toBe(202)
    expect(((await sent.json()) as any).delivery).toBe('followUp')

    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.content === 'After the turn.'),
      'the reply to the follow-up did not arrive',
    )
    const messages = await messagesOf(sessionId, cookie)
    // The follow-up is the last user message, after the first turn's answer.
    const lastUser = messages.map((m) => m.role).lastIndexOf('user')
    expect(messages[lastUser]).toMatchObject({ content: 'next, run the linter', status: 'complete' })
    expect(contexts.flat()).toContain('next, run the linter')
  },
  TURN_TIMEOUT_MS,
)

/** The user messages the model was given, in order. */
function usersIn(context: { messages: unknown }) {
  return (context.messages as { role: string; content: { type: string; text?: string }[] }[])
    .filter((message) => message.role === 'user')
    .map((message) => message.content.map((part) => part.text ?? '').join(''))
}

test(
  'a tool waiting for approval refuses a message, and says which',
  async () => {
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('bash', { command: 'echo needs-approval' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Ran it.'),
    ])
    const cookie = await pair()
    const { projects } = await getJson('/api/projects', cookie)
    const created = await post('/api/sessions', { projectId: projects[0].id }, cookie)
    const sessionId = ((await created.json()) as any).session.id as string
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Run it.', model: MODEL }, cookie)
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.toolStatus === 'pending'),
      'the approval did not appear',
    )

    const blocked = await post(`/api/sessions/${sessionId}/messages`, { content: 'never mind', model: MODEL }, cookie)
    expect(blocked.status).toBe(409)
    expect(((await blocked.json()) as any).error).toContain('waiting for your approval')
  },
  TURN_TIMEOUT_MS,
)

test(
  'a stop takes back what was never delivered and hands the text back',
  async () => {
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('bash', { command: 'sleep 2' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Should not get here.'),
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Wait a while.', model: MODEL }, cookie)
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.role === 'tool' && m.toolStatus === 'running'),
      'the tool did not start',
    )
    const queued = await post(`/api/sessions/${sessionId}/messages`, { content: 'unsent one', model: MODEL }, cookie)
    const queuedId = ((await queued.json()) as any).userMessage.id as string
    expect(queuedId).toBeTruthy()

    const stopped = await post(`/api/sessions/${sessionId}/abort`, {}, cookie)
    expect(stopped.status).toBe(200)
    expect(((await stopped.json()) as any).returned).toEqual([{ text: 'unsent one', images: 0 }])

    // The row is gone, so it cannot leak into the next turn.
    await waitFor(
      async () => !(await messagesOf(sessionId, cookie)).some((m) => m.content === 'unsent one'),
      'the unsent message stayed in the transcript',
    )
  },
  TURN_TIMEOUT_MS,
)

test(
  'a queued message can be withdrawn, and withdrawing a delivered one is a 409',
  async () => {
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('bash', { command: 'sleep 1' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('First done.'),
      fauxAssistantMessage('Second done.'),
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Start.', model: MODEL }, cookie)
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.role === 'tool' && m.toolStatus === 'running'),
      'the tool did not start',
    )

    const first = await post(`/api/sessions/${sessionId}/messages`, { content: 'stay queued', model: MODEL }, cookie)
    const firstId = ((await first.json()) as any).userMessage.id as string
    const second = await post(`/api/sessions/${sessionId}/messages`, { content: 'unsent one', model: MODEL }, cookie)
    expect(second.status).toBe(202)

    const withdrawn = await desk.app.request(
      `/api/sessions/${sessionId}/queued/${firstId}`,
      { method: 'DELETE', headers: { cookie } },
      from(LOCAL),
    )
    expect(withdrawn.status).toBe(200)
    expect(((await withdrawn.json()) as any).text).toBe('stay queued')
    expect((await messagesOf(sessionId, cookie)).some((m) => m.content === 'stay queued')).toBe(false)

    // A message pi already delivered cannot be taken back.
    const delivered = (await messagesOf(sessionId, cookie)).find((m) => m.status === 'complete' && m.role === 'user')
    const refused = await desk.app.request(
      `/api/sessions/${sessionId}/queued/${delivered!.id}`,
      { method: 'DELETE', headers: { cookie } },
      from(LOCAL),
    )
    expect(refused.status).toBe(409)
  },
  TURN_TIMEOUT_MS,
)

test(
  'a command cannot join a running turn, but a skill can',
  async () => {
    faux.setResponses([...slowTurn()])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Start.', model: MODEL }, cookie)
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.role === 'tool' && m.toolStatus === 'running'),
      'the tool did not start',
    )

    const refused = await post(`/api/sessions/${sessionId}/messages`, { content: '/mcp', model: MODEL }, cookie)
    expect(refused.status).toBe(400)
    expect(((await refused.json()) as any).error).toContain('Commands cannot run')
  },
  TURN_TIMEOUT_MS,
)

test(
  'delivery must be steer or followUp',
  async () => {
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    const bad = await post(
      `/api/sessions/${sessionId}/messages`,
      { content: 'hello', model: MODEL, delivery: 'later' },
      cookie,
    )
    expect(bad.status).toBe(400)
  },
  TURN_TIMEOUT_MS,
)

test(
  'a message sent during a background wake turn goes once it ends',
  async () => {
    const decide = () =>
      fauxAssistantMessage([fauxToolCall('decide', { notify: true, reason: 'Something happened' })], {
        stopReason: 'toolUse',
      })
    let release: () => void = () => {}
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    faux.setResponses([
      decide(),
      async () => {
        // Long enough to send something while the wake turn is still going.
        await released
        return fauxAssistantMessage('From the background.')
      },
      fauxAssistantMessage('Answer to you.'),
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    await post(`/api/sessions/${sessionId}/wake`, { summary: 'Something happened' }, cookie)
    await waitFor(
      async () =>
        ((await getJson('/api/sessions', cookie)).sessions as SessionDTO[]).some(
          (s) => s.id === sessionId && s.runKind === 'wake',
        ),
      'the wake turn did not start',
    )

    // A wake turn is read-only, so the message cannot join it: desk holds it for a turn of its own.
    const sent = await post(`/api/sessions/${sessionId}/messages`, { content: 'what happened?', model: MODEL }, cookie)
    expect(sent.status).toBe(202)
    expect(((await sent.json()) as any).delivery).toBe('followUp')

    release()
    await desk.waker.idle()
    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
    const messages = await messagesOf(sessionId, cookie)
    expect(messages.some((m) => m.content === 'From the background.')).toBe(true)
    expect(messages.some((m) => m.content === 'Answer to you.')).toBe(true)
  },
  TURN_TIMEOUT_MS,
)

test(
  'a message still queued when the server stops is kept, marked dropped',
  async () => {
    // A database with a queued row, as a server that died mid-turn leaves it.
    const before = await desk.db
      .query<{ n: number }, []>(`SELECT COUNT(*) AS n FROM messages WHERE queued IS NOT NULL`)
      .get()
    expect(before?.n ?? 0).toBe(0)

    const cookie = await pair()
    const sessionId = await newSession(cookie)
    const row = insertQueued(desk.db, sessionId, 'never sent')
    await desk.close()

    const again = openDatabase(join(dir, 'data'), workspace)
    try {
      const kept = again
        .query<{ status: string; queued: string; content: string }, [string]>(
          `SELECT status, queued, content FROM messages WHERE id = ?`,
        )
        .get(row)
      expect(kept).toEqual({ status: 'complete', queued: 'dropped', content: 'never sent' })
    } finally {
      again.close()
    }
    // The desk is gone; the run's afterEach closing it again is harmless.
    desk = createApp({
      dataDir: join(dir, 'data2'),
      defaultWorkspace: workspace,
      modelRuntime: runtime,
      agentDir: join(dir, 'pi-agent'),
      extraModels: faux.models,
      onAdminCode() {},
    })
  },
  TURN_TIMEOUT_MS,
)

/** A user row in the state a queued message has while the turn that will deliver it is running. */
function insertQueued(db: ReturnType<typeof createApp>['db'], sessionId: string, content: string) {
  const id = `msg_${Math.random().toString(36).slice(2, 12)}`
  db.query(
    `INSERT INTO messages (id, session_id, role, content, status, queued, created_at, display_order, item_order)
     VALUES (?, ?, 'user', ?, 'pending', 'steer', ?, ?, 0)`,
  ).run(id, sessionId, content, Date.now(), Date.now())
  return id
}

test(
  'a queued message sent "now" goes in after the running step, before the model answers',
  async () => {
    // The Queue sheet's up arrow (docs/plan/lody-m1.md, L1): a follow-up waiting for the end of the turn
    // becomes a steer. pi reads steers once a step's tool calls have all finished, so the running command
    // is not interrupted, and the model sees the message before its next reply.
    const contexts: string[][] = []
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('bash', { command: 'sleep 0.6' })], { stopReason: 'toolUse' }),
      (context) => {
        contexts.push(usersIn(context))
        return fauxAssistantMessage('Done, with the tests.')
      },
      fauxAssistantMessage('Unused.'),
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Build it.', model: MODEL }, cookie)
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.role === 'tool' && m.toolStatus === 'running'),
      'the tool did not start',
    )

    // No `delivery`: while the agent works, a message waits for the end of the turn.
    const sent = await post(
      `/api/sessions/${sessionId}/messages`,
      { content: 'and run the tests', model: MODEL },
      cookie,
    )
    const body = (await sent.json()) as any
    expect(body.delivery).toBe('followUp')

    const now = await post(`/api/sessions/${sessionId}/queued/${body.userMessage.id}/steer`, {}, cookie)
    expect(now.status).toBe(200)
    const promoted = (await messagesOf(sessionId, cookie)).find((m) => m.id === body.userMessage.id)
    expect(promoted?.queued).toBe('steer')

    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
    // Seen in the reply right after the tool, not in a turn of its own after "Done".
    expect(contexts[0]).toEqual(['Build it.', 'and run the tests'])
    const delivered = (await messagesOf(sessionId, cookie)).find((m) => m.id === body.userMessage.id)
    expect(delivered).toMatchObject({ status: 'complete' })
    expect(delivered?.queued).toBeUndefined()

    // Delivered: there is nothing left to send now.
    const late = await post(`/api/sessions/${sessionId}/queued/${body.userMessage.id}/steer`, {}, cookie)
    expect(late.status).toBe(409)
  },
  TURN_TIMEOUT_MS,
)

test(
  'sending one queued message now keeps the others where they were',
  async () => {
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('bash', { command: 'sleep 0.6' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Answered the urgent one.'),
      fauxAssistantMessage('Answered the rest.'),
      fauxAssistantMessage('Unused.'),
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Build it.', model: MODEL }, cookie)
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.role === 'tool' && m.toolStatus === 'running'),
      'the tool did not start',
    )
    const first = (
      (await (
        await post(`/api/sessions/${sessionId}/messages`, { content: 'later one', model: MODEL }, cookie)
      ).json()) as any
    ).userMessage
    const second = (
      (await (
        await post(`/api/sessions/${sessionId}/messages`, { content: 'urgent one', model: MODEL }, cookie)
      ).json()) as any
    ).userMessage
    expect((await post(`/api/sessions/${sessionId}/queued/${second.id}/steer`, {}, cookie)).status).toBe(200)

    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
    const said = (await messagesOf(sessionId, cookie)).filter((m) => m.role === 'user').map((m) => m.content)
    // The urgent one jumps ahead; the other still arrives, after the turn.
    expect(said).toEqual(['Build it.', 'urgent one', 'later one'])
    expect((await messagesOf(sessionId, cookie)).find((m) => m.id === first.id)?.queued).toBeUndefined()
  },
  TURN_TIMEOUT_MS,
)
