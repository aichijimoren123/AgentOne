import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from './app.ts'
import { chunkText, inferCommand } from './agent.ts'
import type { MessageDTO, SessionDTO } from './types.ts'

type Desk = ReturnType<typeof createApp>

let desk: Desk
let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-'))
  desk = createApp({
    dataDir: dir,
    mockDelayMs: 0,
    onPairingCode() {},
  })
})

afterEach(() => {
  desk.close()
  rmSync(dir, { recursive: true, force: true })
})

test('inferCommand prefers the words in the prompt', () => {
  expect(inferCommand('please run git status')).toBe('git status --short')
  expect(inferCommand('安装依赖')).toBe('bun install')
  expect(inferCommand('anything else')).toBe('bun test')
  expect(chunkText('hello there friend').join('')).toBe('hello there friend')
})

test('health is public and sessions are not', async () => {
  const health = await desk.app.request('/api/health')
  expect(health.status).toBe(200)
  const who = await desk.app.request('/api/whoami')
  expect(who.status).toBe(200)
  expect(await readJson(who)).toEqual({ paired: false })
  const sessions = await desk.app.request('/api/sessions')
  expect(sessions.status).toBe(401)
})

test('pairing code works once and then is rejected', async () => {
  const code = desk.getPairingCode()
  const wrong = await post('/api/pair', { code: 'XXXX-XX' })
  expect(wrong.status).toBe(401)

  const paired = await post('/api/pair', { code, label: 'Test phone' })
  expect(paired.status).toBe(200)
  const cookie = cookieHeader(paired)
  const body = await readJson(paired)
  expect(body.device.label).toBe('Test phone')

  const reused = await post('/api/pair', { code })
  expect(reused.status).toBe(401)

  const me = await desk.app.request('/api/me', { headers: { cookie } })
  expect(me.status).toBe(200)
  const profile = await readJson(me)
  expect(profile.device.label).toBe('Test phone')
  expect(profile.dataDir).toBe(dir)
})

test('an expired code is replaced and the new one pairs', async () => {
  const stale = desk.getPairingCode()
  desk.db.query(`UPDATE devices SET pairing_expires_at = ? WHERE paired_at IS NULL`).run(Date.now() - 5_000)
  const expired = await post('/api/pair', { code: stale })
  expect(expired.status).toBe(401)
  const fresh = desk.getPairingCode()
  expect(fresh).not.toBe(stale)
  const paired = await post('/api/pair', { code: fresh, label: 'After expiry' })
  expect(paired.status).toBe(200)
})

test('seeded desk has projects, sessions, and a pending shell call', async () => {
  const cookie = await pair()
  const projects = await getJson('/api/projects', cookie)
  expect(projects.projects.map((project: { slug: string }) => project.slug)).toEqual([
    'agent-desk',
    'field-notes',
    'lighthouse',
  ])
  const sessions = await getJson('/api/sessions', cookie)
  expect(sessions.sessions[0].id).toBe('sess_pairing')
  expect(sessions.sessions[0].status).toBe('working')
  const transcript = await getJson('/api/sessions/sess_pairing/messages', cookie)
  const tool = transcript.messages.find((message: MessageDTO) => message.role === 'tool')
  expect(tool.toolStatus).toBe('pending')
  expect(tool.toolInput.command).toBe('bun test')
  expect(transcript.messages.some((message: MessageDTO) => message.content.includes('**You asked**'))).toBe(true)
})

test('sse snapshot starts the event stream', async () => {
  const cookie = await pair()
  const controller = new AbortController()
  const response = await desk.app.request('/api/sessions/sess_layout/stream', {
    headers: { cookie },
    signal: controller.signal,
  })
  expect(response.headers.get('content-type') ?? '').toContain('text/event-stream')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('missing stream body')
  const { value } = await reader.read()
  const text = new TextDecoder().decode(value)
  expect(text).toContain('event: snapshot')
  expect(text).toContain('Three-pane layout notes')
  controller.abort()
  await reader.cancel()
})

test('approve on the seeded shell call resumes a markdown coda', async () => {
  const cookie = await pair()
  const blocked = await post('/api/sessions/sess_pairing/messages', { content: 'again', model: 'desk-mock' }, cookie)
  expect(blocked.status).toBe(409)

  const decision = await post(
    '/api/tool-calls/msg_pairing_tool/decision',
    { decision: 'approve', model: 'desk-mock' },
    cookie,
  )
  expect(decision.status).toBe(200)

  const done = await waitForSession('sess_pairing', cookie, (session) => session.status === 'settled')
  expect(done.status).toBe('settled')
  const transcript = await getJson('/api/sessions/sess_pairing/messages', cookie)
  const tool = transcript.messages.find((message: MessageDTO) => message.id === 'msg_pairing_tool')
  expect(tool.toolStatus).toBe('approved')
  expect(tool.content).toContain('8 pass')
  expect(transcript.messages.some((message: MessageDTO) => message.content.includes('| Check | Result |'))).toBe(true)
  expect(transcript.messages.some((message: MessageDTO) => message.content.includes('[Bun](https://bun.sh)'))).toBe(true)
})

test('deny records the refusal and does not invent a passing table', async () => {
  const cookie = await pair()
  const created = await post('/api/sessions', { projectId: 'proj_lighthouse', title: 'New chat' }, cookie)
  expect(created.status).toBe(201)
  const sessionId = (await readJson(created)).session.id as string

  const sent = await post(
    `/api/sessions/${sessionId}/messages`,
    { content: 'Check git status before I edit the crop.', model: 'desk-mock' },
    cookie,
  )
  expect(sent.status).toBe(202)
  const sentBody = await readJson(sent)
  expect(sentBody.session.title).toContain('Check git status')

  const tool = await waitForMessage(sessionId, cookie, (message) => message.role === 'tool' && message.toolStatus === 'pending')
  expect(tool.toolInput?.command).toBe('git status --short')

  const decision = await post(`/api/tool-calls/${tool.id}/decision`, { decision: 'deny' }, cookie)
  expect(decision.status).toBe(200)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  const transcript = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const resolved = transcript.messages.find((message: MessageDTO) => message.id === tool.id)
  expect(resolved.toolStatus).toBe('denied')
  expect(transcript.messages.some((message: MessageDTO) => message.content.startsWith('Denied.'))).toBe(true)
  expect(transcript.messages.some((message: MessageDTO) => message.content.includes('| Check | Result |'))).toBe(false)
})

test('mini model skips the summary table', async () => {
  const cookie = await pair()
  const created = await post('/api/sessions', { projectId: 'proj_field_notes' }, cookie)
  const sessionId = (await readJson(created)).session.id as string
  await post(
    `/api/sessions/${sessionId}/messages`,
    { content: 'Run the notes check.', model: 'desk-mock-mini' },
    cookie,
  )
  const tool = await waitForMessage(sessionId, cookie, (message) => message.toolStatus === 'pending')
  await post(`/api/tool-calls/${tool.id}/decision`, { decision: 'approve', model: 'desk-mock' }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  const transcript = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const coda = transcript.messages.filter((message: MessageDTO) => message.role === 'assistant').at(-1)
  expect(coda.content).toContain('did not run on this machine')
  expect(coda.content.includes('| Check | Result |')).toBe(false)
})

test('projects and session titles can be created', async () => {
  const cookie = await pair()
  const created = await post(
    '/api/projects',
    { name: 'Widget', workspacePath: '~/code/widget' },
    cookie,
  )
  expect(created.status).toBe(201)
  const project = (await readJson(created)).project
  expect(project.slug).toBe('widget')
  const session = await post('/api/sessions', { projectId: project.id, title: 'Draft' }, cookie)
  const sessionId = (await readJson(session)).session.id as string
  const renamed = await desk.app.request(`/api/sessions/${sessionId}`, {
    method: 'PATCH',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify({ title: 'Draft notes' }),
  })
  expect(renamed.status).toBe(200)
  expect((await readJson(renamed)).session.title).toBe('Draft notes')
})

async function pair() {
  const response = await post('/api/pair', { code: desk.getPairingCode(), label: 'Test browser' })
  expect(response.status).toBe(200)
  return cookieHeader(response)
}

async function post(path: string, body: unknown, cookie?: string) {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (cookie) headers.set('cookie', cookie)
  return desk.app.request(path, {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
  })
}

async function getJson(path: string, cookie: string) {
  const response = await desk.app.request(path, { headers: { cookie } })
  expect(response.status).toBe(200)
  return readJson(response)
}

function readJson(response: Response): Promise<any> {
  return response.json() as Promise<any>
}

function cookieHeader(response: Response) {
  const raw = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? ''
  const pair = raw.split(';')[0] ?? ''
  if (!pair.startsWith('agent_desk_token=')) throw new Error(`expected pairing cookie, got ${raw}`)
  return pair
}

async function waitForSession(id: string, cookie: string, predicate: (session: SessionDTO) => boolean) {
  const started = Date.now()
  for (;;) {
    const payload = await getJson('/api/sessions', cookie)
    const session = payload.sessions.find((item: SessionDTO) => item.id === id)
    if (session && predicate(session)) return session as SessionDTO
    if (Date.now() - started > 4_000) throw new Error(`session ${id} did not reach the expected state`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function waitForMessage(sessionId: string, cookie: string, predicate: (message: MessageDTO) => boolean) {
  const started = Date.now()
  for (;;) {
    const payload = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
    const message = payload.messages.find(predicate)
    if (message) return message as MessageDTO
    if (Date.now() - started > 4_000) throw new Error('message did not appear')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
