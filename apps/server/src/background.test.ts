import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxToolCall,
  type FauxProviderHandle,
} from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from './app.ts'
import { enqueueWake } from './wake-store.ts'
import type { WakeEventDTO } from './types.ts'

const LOCAL = '127.0.0.1'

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
    onPairingCode() {},
    onAdminCode() {},
  })
}

const decide = (notify: boolean, reason: string) =>
  fauxAssistantMessage([fauxToolCall('decide', { notify, reason })], { stopReason: 'toolUse' })
/** The final message of a reply: the turn ends with it. */
const say = (text: string) => fauxAssistantMessage([fauxToolCall('send_message', { text, last: true })], { stopReason: 'toolUse' })

// ---------------------------------------------------------------------------------------------
// Urgent events

test('an urgent event goes out during quiet hours; the ordinary one next to it waits', async () => {
  const cookie = await pair()
  const now = Date.now()
  const clock = (ms: number) => new Date(ms).toISOString().slice(11, 16)
  await put('/api/wake-policy', { timeZone: 'UTC', quietHours: { start: clock(now - 60_000), end: clock(now + 2 * 60 * 60_000) } }, cookie)
  const id = await newSession(cookie)
  // Stored together, so they are claimed as one batch.
  const ordinary = enqueueWake(desk.db, { sessionId: id, source: 'manual', summary: 'Nightly report' }, now).event
  const urgent = enqueueWake(desk.db, { sessionId: id, source: 'manual', summary: 'Production is down', urgent: true }, now).event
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
  const byId = new Map(((await getJson(`/api/sessions/${id}/wakes`, cookie)).wakes as WakeEventDTO[]).map((wake) => [wake.id, wake]))
  expect(byId.get(urgent.id)).toMatchObject({ status: 'notified', urgent: true })
  expect(byId.get(ordinary.id)).toMatchObject({ status: 'pending', hold: 'quiet-hours', urgent: false })
  expect(judged).toContain('Production is down')
  expect(judged).not.toContain('Nightly report')
  expect((await post(`/api/sessions/${id}/wake`, { summary: 'x', urgent: 'yes' }, cookie)).status).toBe(400)
})

// ---------------------------------------------------------------------------------------------
// Helpers

async function pair() {
  const response = await post('/api/pair', { code: desk.getPairingCode(), label: 'Test browser' })
  const raw = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? ''
  return raw.split(';')[0] ?? ''
}

async function newSession(cookie: string): Promise<string> {
  const { projects } = await getJson('/api/projects', cookie)
  return (await readJson(await post('/api/sessions', { projectId: projects[0].id }, cookie))).session.id as string
}

function request(path: string, method: string, cookie: string, body?: unknown, address = LOCAL, extra: Record<string, string> = {}) {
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
const put = (path: string, body: unknown, cookie: string) => request(path, 'PUT', cookie, body)

async function getJson(path: string, cookie: string) {
  const response = await request(path, 'GET', cookie)
  expect(response.status).toBe(200)
  return readJson(response)
}

function readJson(response: Response): Promise<any> {
  return response.json() as Promise<any>
}
