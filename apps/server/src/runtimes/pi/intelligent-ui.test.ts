import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  fauxAssistantMessage,
  fauxProvider,
  type FauxProviderHandle,
  type FauxResponseFactory,
} from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from '../../app.ts'
import { INTELLIGENT_UI_SKILL, richRepliesEnabled } from './intelligent-ui.ts'

const MODEL = 'faux/faux-1'
const LOCAL = '127.0.0.1'
const preloadAgentDir = process.env.PI_CODING_AGENT_DIR

let dir: string
let agentDir: string
let faux: FauxProviderHandle
let desk: ReturnType<typeof createApp>

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'rich-replies-')))
  agentDir = join(dir, 'pi-agent')
  const workspace = join(dir, 'workspace')
  mkdirSync(agentDir)
  mkdirSync(workspace)
  process.env.PI_CODING_AGENT_DIR = agentDir
  const runtime = await ModelRuntime.create({
    authPath: join(dir, 'auth.json'),
    modelsPath: null,
    refreshOnCreate: false,
  })
  faux = fauxProvider({ tokensPerSecond: 100_000 })
  runtime.registerNativeProvider(faux.provider)
  desk = createApp({
    dataDir: join(dir, 'data'),
    defaultWorkspace: workspace,
    modelRuntime: runtime,
    agentDir,
    extraModels: faux.models,
  })
})

afterEach(async () => {
  await desk.close()
  process.env.PI_CODING_AGENT_DIR = preloadAgentDir
  rmSync(dir, { recursive: true, force: true })
})

async function post(path: string, body: unknown, cookie?: string, method = 'POST') {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (cookie) headers.set('cookie', cookie)
  return desk.app.request(
    path,
    { method, headers, body: JSON.stringify(body) },
    { requestIP: () => ({ address: LOCAL }) },
  )
}

async function getJson(path: string, cookie: string) {
  const res = await desk.app.request(path, { headers: { cookie } }, { requestIP: () => ({ address: LOCAL }) })
  expect(res.status).toBe(200)
  return (await res.json()) as any
}

async function pair() {
  const res = await post('/auth/register', { email: 'o@e.com', password: 'correct-horse-battery', label: 't' })
  const raw = res.headers.getSetCookie?.()[0] ?? res.headers.get('set-cookie') ?? ''
  return raw.split(';')[0]!
}

async function createChat(cookie: string, approvalMode?: 'ask' | 'auto' | 'full') {
  const { projects } = await getJson('/api/projects', cookie)
  const pid = projects[0].id as string
  const res = await post('/api/sessions', { projectId: pid, title: 'Plugin chat', approvalMode }, cookie)
  const { session } = (await res.json()) as { session: { id: string } }
  return { projectId: pid, sessionId: session.id }
}

async function waitForSession(sessionId: string, cookie: string, predicate: (s: any) => boolean) {
  for (let i = 0; i < 150; i++) {
    const { sessions } = await getJson('/api/sessions', cookie)
    const session = sessions.find((s: any) => s.id === sessionId)
    if (session && predicate(session)) return session
    await new Promise((r) => setTimeout(r, 30))
  }
  throw new Error('timed out waiting for session')
}

const settings = () => JSON.parse(readFileSync(join(agentDir, 'settings.json'), 'utf8')) as { extensions?: string[] }

/** Sends a message and returns the system messages the model was given for it, as text. */
async function given(sessionId: string, cookie: string) {
  let seen: string[] = []
  const respond: FauxResponseFactory = (context) => {
    seen = context.messages.filter((message) => message.role === 'system').map((message) => JSON.stringify(message))
    return fauxAssistantMessage('Done.')
  }
  faux.setResponses([respond])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'hi', model: MODEL }, cookie)
  for (let i = 0; i < 150 && seen.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 20))
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  return seen
}

test('a chat carries the skill by name and path, never its text; the switch takes it out of an open chat', async () => {
  const cookie = await pair()
  const { sessionId } = await createChat(cookie)
  const [on] = await given(sessionId, cookie)
  expect(on).toContain('<name>intelligent-ui</name>')
  expect(on).toContain(INTELLIGENT_UI_SKILL)
  expect(on).not.toContain('# Rich replies')

  const off = await post('/api/rich-replies', { enabled: false }, cookie, 'PUT')
  expect(await off.json()).toEqual({ enabled: false })
  const { sessionId: fresh } = await createChat(cookie)
  expect((await given(fresh, cookie)).join()).not.toContain('intelligent-ui')
  // pi keeps what the open chat was told and follows it with the section that replaces it.
  const reopened = await given(sessionId, cookie)
  expect(reopened).toHaveLength(2)
  expect(reopened[1]).toContain('skills')
  expect(reopened[1]).not.toContain('intelligent-ui')
}, 30_000)

test('the switch writes the entry pi reads and leaves the others alone', async () => {
  writeFileSync(
    join(agentDir, 'settings.json'),
    JSON.stringify({ defaultModel: 'x', extensions: ['-builtin:mcp', '+builtin:intelligent-ui'] }),
  )
  const cookie = await pair()
  expect(await getJson('/api/rich-replies', cookie)).toEqual({ enabled: true })
  await post('/api/rich-replies', { enabled: false }, cookie, 'PUT')
  expect(settings()).toMatchObject({
    defaultModel: 'x',
    extensions: ['-builtin:mcp', '-builtin:intelligent-ui'],
  })
  expect(await getJson('/api/rich-replies', cookie)).toEqual({ enabled: false })
  await post('/api/rich-replies', { enabled: true }, cookie, 'PUT')
  expect(settings().extensions).toEqual(['-builtin:mcp'])
})

test('it is on by default, asks for a yes or no, and needs a signed-in browser', async () => {
  expect(existsSync(INTELLIGENT_UI_SKILL)).toBe(true)
  expect(richRepliesEnabled(agentDir)).toBe(true)
  const cookie = await pair()
  expect((await post('/api/rich-replies', { enabled: 'no' }, cookie, 'PUT')).status).toBe(400)
  expect((await post('/api/rich-replies', { enabled: false }, undefined, 'PUT')).status).toBe(401)
  expect(richRepliesEnabled(agentDir)).toBe(true)
})
