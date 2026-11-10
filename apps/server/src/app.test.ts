import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type FauxProviderHandle,
} from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from './app.ts'
import { resultText, titleFromPrompt } from './agent.ts'
import type { MessageDTO, SessionDTO } from './types.ts'

type Desk = ReturnType<typeof createApp>

const MODEL = 'faux/faux-1'

let desk: Desk
let dir: string
let workspace: string
let faux: FauxProviderHandle
let runtime: ModelRuntime

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-'))
  workspace = join(dir, 'workspace')
  mkdirSync(workspace)
  writeFileSync(join(workspace, 'notes.txt'), 'first line\nsecond line\n')
  runtime = await ModelRuntime.create({
    authPath: join(dir, 'auth.json'),
    modelsPath: null,
    refreshOnCreate: false,
  })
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
  })
}

test('helpers trim titles and flatten tool results', () => {
  expect(titleFromPrompt('  short   prompt ')).toBe('short prompt')
  expect(titleFromPrompt('x'.repeat(60))).toHaveLength(48)
  expect(resultText({ content: [{ type: 'text', text: 'a' }, { type: 'image' }, { type: 'text', text: 'b' }] })).toBe(
    'a\n[image]\nb',
  )
  expect(resultText(null)).toBe('')
})

test('health is public and sessions are not', async () => {
  const health = await desk.app.request('/api/health')
  expect(health.status).toBe(200)
  const who = await desk.app.request('/api/whoami')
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
  expect((await readJson(paired)).device.label).toBe('Test phone')

  const reused = await post('/api/pair', { code })
  expect(reused.status).toBe(401)

  const me = await getJson('/api/me', cookie)
  expect(me.device.label).toBe('Test phone')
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

test('a new desk starts with one project on the default workspace and lists models', async () => {
  const cookie = await pair()
  const { projects } = await getJson('/api/projects', cookie)
  expect(projects).toHaveLength(1)
  expect(projects[0].workspacePath).toBe(workspace)
  const { sessions } = await getJson('/api/sessions', cookie)
  expect(sessions).toEqual([])
  const models = await getJson('/api/models', cookie)
  expect(models.models.map((model: { id: string }) => model.id)).toContain(MODEL)
  expect(models.defaultModel).toBe(MODEL)
})

test('text streams in and read-only tools run without asking', async () => {
  faux.setResponses([
    fauxAssistantMessage([fauxText('Reading the notes.'), fauxToolCall('read', { path: 'notes.txt' })], {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage('The file has two lines.'),
  ])
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  const sent = await post(`/api/sessions/${sessionId}/messages`, { content: 'What is in notes.txt?', model: MODEL }, cookie)
  expect(sent.status).toBe(202)
  expect((await readJson(sent)).session.title).toBe('What is in notes.txt?')

  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  expect(messages.map((message: MessageDTO) => message.role)).toEqual(['user', 'assistant', 'tool', 'assistant'])
  const tool = messages[2] as MessageDTO
  expect(tool.toolName).toBe('read')
  expect(tool.toolStatus).toBe('done')
  expect(tool.toolInput).toEqual({ path: 'notes.txt' })
  expect(tool.content).toContain('second line')
  expect(messages[3].content).toBe('The file has two lines.')
  expect(messages.every((message: MessageDTO) => message.status === 'complete')).toBe(true)
})

test('bash waits for approval, then runs in the workspace', async () => {
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('bash', { command: 'echo hello-from-pi && pwd' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('It printed the greeting.'),
  ])
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Say hello from the shell.', model: MODEL }, cookie)

  const pending = await waitForMessage(sessionId, cookie, (message) => message.toolStatus === 'pending')
  expect(pending.toolName).toBe('bash')
  expect(pending.toolInput?.command).toBe('echo hello-from-pi && pwd')
  expect(faux.getPendingResponseCount()).toBe(1)

  const blocked = await post(`/api/sessions/${sessionId}/messages`, { content: 'again', model: MODEL }, cookie)
  expect(blocked.status).toBe(409)

  const decision = await post(`/api/tool-calls/${pending.id}/decision`, { decision: 'approve' }, cookie)
  expect(decision.status).toBe(200)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const tool = messages.find((message: MessageDTO) => message.id === pending.id)
  expect(tool.toolStatus).toBe('done')
  expect(tool.content).toContain('hello-from-pi')
  expect(tool.content).toContain(workspace.split('/').at(-1))
  expect(messages.at(-1).content).toBe('It printed the greeting.')

  const again = await post(`/api/tool-calls/${pending.id}/decision`, { decision: 'approve' }, cookie)
  expect(again.status).toBe(409)
})

test('deny stops the run without executing the command', async () => {
  const marker = join(workspace, 'should-not-exist')
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('bash', { command: `touch ${marker}` })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('This reply should never be requested.'),
  ])
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Make a file.', model: MODEL }, cookie)
  const pending = await waitForMessage(sessionId, cookie, (message) => message.toolStatus === 'pending')
  await post(`/api/tool-calls/${pending.id}/decision`, { decision: 'deny' }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  expect(messages.find((message: MessageDTO) => message.id === pending.id).toolStatus).toBe('denied')
  expect(await Bun.file(marker).exists()).toBe(false)
  expect(faux.getPendingResponseCount()).toBe(1)
})

test('stop cancels a call that is waiting for approval', async () => {
  faux.setResponses([fauxAssistantMessage([fauxToolCall('write', { path: 'x.txt', content: 'x' })], { stopReason: 'toolUse' })])
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Write x.', model: MODEL }, cookie)
  const pending = await waitForMessage(sessionId, cookie, (message) => message.toolStatus === 'pending')
  const stopped = await post(`/api/sessions/${sessionId}/abort`, {}, cookie)
  expect(stopped.status).toBe(200)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  expect(messages.find((message: MessageDTO) => message.id === pending.id).toolStatus).toBe('denied')
  expect(await Bun.file(join(workspace, 'x.txt')).exists()).toBe(false)
})

test('the pi transcript survives a server restart', async () => {
  const seen: number[] = []
  faux.setResponses([
    fauxAssistantMessage('Noted: the code word is heron.'),
    (context) => {
      seen.push(context.messages.length)
      return fauxAssistantMessage('heron')
    },
  ])
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  await post(`/api/sessions/${sessionId}/messages`, { content: 'The code word is heron.', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

  await desk.close()
  desk = open()
  const cookieAfter = await pair()
  await post(`/api/sessions/${sessionId}/messages`, { content: 'What was the code word?', model: MODEL }, cookieAfter)
  await waitForSession(sessionId, cookieAfter, (session) => session.status === 'settled')
  // user, assistant, user: the first exchange came back from pi's session file.
  expect(seen[0]).toBeGreaterThanOrEqual(3)
  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookieAfter)
  expect(messages.at(-1).content).toBe('heron')
})

test('a model error and a missing workspace both land in the transcript', async () => {
  faux.setResponses([fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'invalid request body' })])
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Hi', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  let { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  expect(messages.at(-1).content).toContain('invalid request body')

  const created = await post('/api/projects', { name: 'Gone', workspacePath: join(dir, 'missing') }, cookie)
  const project = (await readJson(created)).project
  const session = await post('/api/sessions', { projectId: project.id }, cookie)
  const goneId = (await readJson(session)).session.id as string
  await post(`/api/sessions/${goneId}/messages`, { content: 'Hi', model: MODEL }, cookie)
  await waitForSession(goneId, cookie, (item) => item.status === 'settled')
  ;({ messages } = await getJson(`/api/sessions/${goneId}/messages`, cookie))
  expect(messages.at(-1).content).toContain('does not exist')

  const unknown = await post(`/api/sessions/${sessionId}/messages`, { content: 'Hi', model: 'nope/nothing' }, cookie)
  expect(unknown.status).toBe(400)
})

test('sse snapshot starts the event stream', async () => {
  const cookie = await pair()
  const sessionId = await newSession(cookie, 'Stream check')
  const controller = new AbortController()
  const response = await desk.app.request(`/api/sessions/${sessionId}/stream`, {
    headers: { cookie },
    signal: controller.signal,
  })
  expect(response.headers.get('content-type') ?? '').toContain('text/event-stream')
  const reader = response.body?.getReader()
  if (!reader) throw new Error('missing stream body')
  const { value } = await reader.read()
  const text = new TextDecoder().decode(value)
  expect(text).toContain('event: snapshot')
  expect(text).toContain('Stream check')
  controller.abort()
  await reader.cancel()
})

test('projects and session titles can be created', async () => {
  const cookie = await pair()
  const created = await post('/api/projects', { name: 'Widget', workspacePath: '~/code/widget' }, cookie)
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

async function newSession(cookie: string, title?: string) {
  const { projects } = await getJson('/api/projects', cookie)
  const created = await post('/api/sessions', { projectId: projects[0].id, title }, cookie)
  expect(created.status).toBe(201)
  return (await readJson(created)).session.id as string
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
    if (Date.now() - started > 8_000) throw new Error(`session ${id} did not reach the expected state`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

async function waitForMessage(sessionId: string, cookie: string, predicate: (message: MessageDTO) => boolean) {
  const started = Date.now()
  for (;;) {
    const payload = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
    const message = payload.messages.find(predicate)
    if (message) return message as MessageDTO
    if (Date.now() - started > 8_000) throw new Error('message did not appear')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
