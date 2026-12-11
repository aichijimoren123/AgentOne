import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type FauxProviderHandle } from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from '../app.ts'
import type { PushMessage } from './push.ts'
import type { SessionDTO } from '../types.ts'

/**
 * Notifications the desk sends on its own (docs/plan/lody-m1.md, L2): a turn that finished while the
 * user was away, and a tool waiting for approval — which no backgrounded turn can get past.
 */

const MODEL = 'faux/faux-1'
const LOCAL = '127.0.0.1'

let desk: ReturnType<typeof createApp>
let dir: string
let workspace: string
let faux: FauxProviderHandle
let runtime: ModelRuntime
let notified: PushMessage[]
const preloadAgentDir = process.env.PI_CODING_AGENT_DIR

beforeEach(async () => {
  notified = []
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-signal-'))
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
    notify: (message) => notified.push(message),
    // A turn has to look away-worthy; a second of real sleeping does that instead of ten.
    shortTurnMs: 500,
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

async function newSession(cookie: string, approvalMode: 'ask' | 'full' = 'ask'): Promise<string> {
  const { projects } = await getJson('/api/projects', cookie)
  const created = await post('/api/sessions', { projectId: projects[0].id, approvalMode }, cookie)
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

async function waitFor(predicate: () => boolean, what: string) {
  const started = Date.now()
  for (;;) {
    if (predicate()) return
    if (Date.now() - started > 20_000) throw new Error(what)
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

const TURN_TIMEOUT_MS = 25_000

test(
  'a turn that took a while notifies when it finishes',
  async () => {
    faux.setResponses([
      // Bash sleeps long enough that the turn is past the "they are still looking" threshold.
      fauxAssistantMessage([fauxToolCall('bash', { command: 'sleep 1' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('The build is green.'),
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie, 'full')
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Run the build.', model: MODEL }, cookie)
    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

    const finished = notified.filter((message) => message.kind === 'finished')
    expect(finished).toHaveLength(1)
    expect(finished[0]).toMatchObject({
      kind: 'finished',
      title: 'Run the build.',
      body: 'The build is green.',
      tag: `session:${sessionId}`,
    })
  },
  TURN_TIMEOUT_MS,
)

test(
  'a quick turn notifies nothing: whoever asked is still there',
  async () => {
    faux.setResponses([fauxAssistantMessage('Done.')])
    const cookie = await pair()
    const sessionId = await newSession(cookie, 'full')
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Say done.', model: MODEL }, cookie)
    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
    expect(notified.filter((message) => message.kind === 'finished')).toEqual([])
  },
  TURN_TIMEOUT_MS,
)

test(
  'a tool waiting for approval notifies, under its own tag',
  async () => {
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('bash', { command: 'rm -rf build' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Removed.'),
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie, 'ask')
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Clean it up.', model: MODEL }, cookie)
    await waitFor(() => notified.some((message) => message.kind === 'approval'), 'the approval did not notify')

    const approval = notified.find((message) => message.kind === 'approval')
    expect(approval).toMatchObject({
      title: 'Clean it up.',
      body: 'Wants to run: rm -rf build',
      tag: `session:${sessionId}:approval`,
    })

    // Approving lets the turn finish; a stop of the approval is not a failure.
    const pending = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)).messages.find(
      (message: { toolStatus: string | null }) => message.toolStatus === 'pending',
    )
    await post(`/api/tool-calls/${pending.id}/decision`, { decision: 'approve' }, cookie)
    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  },
  TURN_TIMEOUT_MS,
)

test(
  'a stopped turn does not notify that it finished',
  async () => {
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('bash', { command: 'sleep 30' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('Should not get here.'),
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie, 'full')
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Wait.', model: MODEL }, cookie)
    await waitFor(() => true, 'noop')
    await new Promise((resolve) => setTimeout(resolve, 300))
    await post(`/api/sessions/${sessionId}/abort`, {}, cookie)
    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
    expect(notified.filter((message) => message.kind === 'finished')).toEqual([])
  },
  TURN_TIMEOUT_MS,
)
