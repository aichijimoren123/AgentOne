import { afterEach, beforeEach, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Server } from 'bun'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type FauxProviderHandle,
} from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import type { AdminCodeNotice } from '../auth/admin.ts'
import { createApp } from '../app.ts'
import { isAlive, listDescendants } from '../shells/process-tree.ts'
import { createGateway, type Gateway } from './gateway.ts'
import { DEVICE_HEADER, encodeDevice } from './protocol.ts'
import type { PushMessage } from '../push/push.ts'
import {
  connectToHub,
  loadLinkConfig,
  requestJoin,
  saveLinkConfig,
  type HubLink,
  type LinkStatus,
} from './terminal-link.ts'
import type { MessageDTO, SessionDTO } from '../types.ts'

const MODEL = 'faux/faux-1'

let dir: string
let workspace: string
let gateway: Gateway
let server: Server<unknown>
let hubUrl: string
let faux: FauxProviderHandle
let terminal: ReturnType<typeof createApp>
let link: HubLink | null
let statuses: LinkStatus[]
let notified: PushMessage[]
let adminCodes: AdminCodeNotice[]
/** Admin codes the terminal printed on its own console. */
let terminalCodes: AdminCodeNotice[]

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-hub-'))
  workspace = join(dir, 'workspace')
  mkdirSync(workspace)
  writeFileSync(join(workspace, 'notes.txt'), 'first line\nsecond line\n')
  notified = []
  adminCodes = []
  terminalCodes = []
  statuses = []
  link = null
  gateway = createGateway({
    dataDir: join(dir, 'hub'),
    onNotify: (message) => notified.push(message),
    onAdminCode: (notice) => adminCodes.push(notice),
  })
  server = serve()
  hubUrl = `http://127.0.0.1:${server.port}`

  const runtime = await ModelRuntime.create({
    authPath: join(dir, 'auth.json'),
    modelsPath: null,
    refreshOnCreate: false,
  })
  faux = fauxProvider({ tokensPerSecond: 100_000 })
  runtime.registerNativeProvider(faux.provider)
  terminal = createApp({
    dataDir: join(dir, 'terminal'),
    defaultWorkspace: workspace,
    modelRuntime: runtime,
    agentDir: join(dir, 'pi-agent'),
    extraModels: faux.models,
    identity: 'link',
    notify: (message) => link?.notify(message),
    onAdminCode: (notice) => terminalCodes.push(notice),
  })
})

afterEach(async () => {
  link?.close()
  server.stop(true)
  gateway.close()
  await terminal.close()
  rmSync(dir, { recursive: true, force: true })
})

function serve(port = 0) {
  return Bun.serve({ hostname: '127.0.0.1', port, fetch: gateway.fetch, websocket: gateway.websocket, idleTimeout: 60 })
}

async function pair(label = 'Phone') {
  const response = await fetch(`${hubUrl}/api/pair`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: gateway.getPairingCode(), label }),
  })
  expect(response.status).toBe(200)
  return (response.headers.get('set-cookie') ?? '').split(';')[0]!
}

function call(
  path: string,
  cookie: string | null,
  init: { method?: string; body?: unknown; headers?: Record<string, string> } = {},
) {
  const headers: Record<string, string> = { ...init.headers }
  if (cookie) headers.cookie = cookie
  if (init.body !== undefined) headers['content-type'] = 'application/json'
  return fetch(`${hubUrl}${path}`, {
    method: init.method ?? (init.body === undefined ? 'GET' : 'POST'),
    headers,
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  })
}

async function json(response: Response): Promise<any> {
  return response.json()
}

async function until<T>(read: () => T | Promise<T>, ok: (value: T) => boolean, what: string, ms = 5_000): Promise<T> {
  const deadline = Date.now() + ms
  for (;;) {
    const value = await read()
    if (ok(value)) return value
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`)
    await Bun.sleep(20)
  }
}

/** Runs `terminal join` against the hub and approves it from a paired browser. */
async function joinHub(cookie: string, label = 'Mac') {
  let code = ''
  const joining = requestJoin({
    hub: hubUrl,
    label,
    platform: 'darwin',
    version: 'test',
    pollMs: 20,
    onCode: (shown) => (code = shown),
  })
  await until(() => code, Boolean, 'the join code')
  const approved = await call('/api/terminals', cookie, { body: { code } })
  expect(approved.status).toBe(201)
  const config = await joining
  expect(config.terminalId).toBe((await json(approved)).terminal.id)
  return config
}

async function joinAndConnect(cookie: string) {
  const config = await joinHub(cookie)
  link = connectToHub({
    hub: config.hub,
    token: config.token,
    fetch: (request) => terminal.app.fetch(request),
    label: 'Mac',
    platform: 'darwin',
    version: 'test',
    pingMs: 200,
    minDelayMs: 30,
    maxDelayMs: 120,
    onStatus: (status) => statuses.push(status),
  })
  await until(() => gateway.online(config.terminalId), Boolean, 'the terminal to come online')
  return config.terminalId
}

/** Waits until the chat's turn is over, so nothing writes to a closed database after the test. */
function settled(base: string, cookie: string, sessionId: string) {
  return until(
    async () =>
      ((await json(await call(`${base}/sessions`, cookie))).sessions as SessionDTO[]).find(
        (item) => item.id === sessionId,
      ),
    (session) => session?.status === 'settled',
    'the turn to settle',
  )
}

/** Reads an SSE response until `done(text)` says enough arrived. */
async function readStream(response: Response, done: (text: string) => boolean) {
  const reader = response.body!.getReader()
  let text = ''
  const finished = (async () => {
    for (;;) {
      const { value, done: ended } = await reader.read()
      if (ended) return { text, ended: true }
      text += new TextDecoder().decode(value)
      if (done(text)) return { text, ended: false }
    }
  })()
  return { finished, reader, text: () => text }
}

test('a terminal joins with the code its own screen shows, approved from a paired browser', async () => {
  const cookie = await pair()
  let code = ''
  const joining = requestJoin({
    hub: hubUrl,
    label: 'Mac',
    platform: 'darwin',
    version: 'test',
    pollMs: 20,
    onCode: (shown) => (code = shown),
  })
  await until(() => code, Boolean, 'the join code')
  expect(code).toMatch(/^[A-Z0-9]{3}-[A-Z0-9]{3}$/)

  expect((await call('/api/terminals', null, { body: { code } })).status).toBe(401)
  const wrong = await call('/api/terminals', cookie, { body: { code: 'AAA-AAA' } })
  expect(wrong.status).toBe(400)
  const approved = await call('/api/terminals', cookie, {
    body: { code: code.toLowerCase().replace('-', ' '), label: 'Work Mac' },
  })
  expect(approved.status).toBe(201)
  const { terminal: added } = await json(approved)
  expect(added).toMatchObject({ label: 'Work Mac', platform: 'darwin', online: false })

  const config = await joining
  expect(config).toMatchObject({ hub: hubUrl, terminalId: added.id })
  expect(config.token.length).toBeGreaterThan(30)
  // The code works once.
  expect((await call('/api/terminals', cookie, { body: { code } })).status).toBe(400)

  saveLinkConfig(join(dir, 'saved'), config)
  expect(loadLinkConfig(join(dir, 'saved'))).toEqual(config)
  const { terminals } = await json(await call('/api/terminals', cookie))
  expect(terminals.map((item: { label: string }) => item.label)).toEqual(['Work Mac'])
})

test('join requests come only from the command line, and guessing codes cancels every waiting one', async () => {
  const cookie = await pair()
  const fromPage = await call('/api/link/requests', null, {
    body: { secret: 'x'.repeat(32) },
    headers: { origin: 'https://evil.example' },
  })
  expect(fromPage.status).toBe(403)
  expect((await call('/api/link/requests', null, { body: { secret: 'short' } })).status).toBe(400)

  const created = await json(await call('/api/link/requests', null, { body: { secret: 's'.repeat(32), label: 'Box' } }))
  const claim = () => call(`/api/link/requests/${created.id}/claim`, null, { body: { secret: 's'.repeat(32) } })
  expect((await claim()).status).toBe(202)
  expect(
    (await call(`/api/link/requests/${created.id}/claim`, null, { body: { secret: 'wrong'.repeat(8) } })).status,
  ).toBe(404)

  for (let i = 0; i < 9; i += 1)
    expect((await call('/api/terminals', cookie, { body: { code: 'ZZZ-ZZZ' } })).status).toBe(400)
  const last = await call('/api/terminals', cookie, { body: { code: 'ZZZ-ZZZ' } })
  expect((await json(last)).error).toContain('Too many wrong codes')
  // The real code no longer works either.
  expect((await call('/api/terminals', cookie, { body: { code: created.code } })).status).toBe(400)
  expect((await claim()).status).toBe(404)
})

test('only a terminal with its token can open a link, and never from a web page', async () => {
  const cookie = await pair()
  const config = await joinHub(cookie)
  const upgrade = (headers: Record<string, string>) =>
    fetch(`${hubUrl}/api/link`, {
      headers: {
        connection: 'Upgrade',
        upgrade: 'websocket',
        'sec-websocket-version': '13',
        'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
        ...headers,
      },
    })
  expect((await upgrade({})).status).toBe(401)
  expect((await upgrade({ authorization: 'Bearer not-a-token' })).status).toBe(401)
  expect((await upgrade({ authorization: `Bearer ${config.token}`, origin: 'https://evil.example' })).status).toBe(403)
})

test('the hub forwards requests to the terminal, names the device itself, and keeps chats on the terminal', async () => {
  const cookie = await pair('Phone')
  const id = await joinAndConnect(cookie)
  const base = `/api/terminals/${id}`

  expect((await call(`${base}/sessions`, null)).status).toBe(401)
  const { projects } = await json(await call(`${base}/projects`, cookie))
  expect(projects).toHaveLength(1)
  expect(projects[0].workspacePath).toBe(workspace)

  // A browser cannot pose as another device: the hub replaces the header.
  const forged = encodeDevice({ id: 'dev_forged', label: 'Forged', pairedAt: 0, lastSeenAt: null })
  const me = await json(await call(`${base}/me`, cookie, { headers: { [DEVICE_HEADER]: forged } }))
  expect(me.device.label).toBe('Phone')
  expect(me.device.id).not.toBe('dev_forged')
  expect(me.dataDir).toBe(join(dir, 'terminal'))

  faux.setResponses([
    fauxAssistantMessage([fauxText('Reading.'), fauxToolCall('read', { path: 'notes.txt' })], {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage('Two lines.'),
  ])
  const created = await call(`${base}/sessions`, cookie, { body: { projectId: projects[0].id } })
  expect(created.status).toBe(201)
  const sessionId = (await json(created)).session.id as string

  const stream = await readStream(await call(`${base}/sessions/${sessionId}/stream`, cookie), (text) =>
    text.includes('Two lines.'),
  )
  const sent = await call(`${base}/sessions/${sessionId}/messages`, cookie, {
    body: { content: 'What is in notes.txt?', model: MODEL },
  })
  expect(sent.status).toBe(202)
  const { text, ended } = await stream.finished
  expect(ended).toBe(false)
  expect(text).toContain('event: snapshot')
  expect(text).toContain('event: projection')
  expect(text).toContain('first line')
  await stream.reader.cancel()

  await settled(base, cookie, sessionId)
  const { messages } = await json(await call(`${base}/sessions/${sessionId}/messages`, cookie))
  expect(messages.find((message: MessageDTO) => message.toolName === 'read').content).toContain('second line')

  // The chat lives in the terminal's database; the hub has no chat tables at all.
  expect(terminal.db.query('SELECT count(*) AS n FROM sessions').get()).toEqual({ n: 1 })
  const tables = gateway.db
    .query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type = 'table'`)
    .all()
    .map((row) => row.name)
  expect(tables).not.toContain('sessions')
  expect(tables).not.toContain('messages')
})

test('a terminal on a hub machine streams through the link and is killed from the browser', async () => {
  const cookie = await pair('Phone')
  const id = await joinAndConnect(cookie)
  const base = `/api/terminals/${id}`
  const { projects } = await json(await call(`${base}/projects`, cookie))

  const created = await call(`${base}/projects/${projects[0].id}/shells`, cookie, { body: { cols: 90, rows: 20 } })
  expect(created.status).toBe(201)
  const { shell } = await json(created)
  const printed = (sse: string) =>
    [...sse.matchAll(/"data":"([A-Za-z0-9+/=]*)"/g)]
      .map((match) => Buffer.from(match[1] ?? '', 'base64').toString())
      .join('')

  const stream = await readStream(await call(`${base}/shells/${shell.id}/stream`, cookie), (text) =>
    printed(text).includes('via-hub-7'),
  )
  const typed = await call(`${base}/shells/${shell.id}/input`, cookie, {
    body: { data: 'sleep 1000 &\necho "via-hub-$((3 + 4))"\n' },
  })
  expect(typed.status).toBe(200)
  const { text } = await stream.finished
  expect(text).toContain('event: snapshot')
  const sleeper = await until(
    () => listDescendants(shell.pid),
    (pids) => pids.length > 0,
    'the background job',
  )

  const closed = await call(`${base}/shells/${shell.id}`, cookie, { method: 'DELETE' })
  expect(closed.status).toBe(200)
  expect(isAlive(shell.pid)).toBe(false)
  for (const pid of sleeper) expect(isAlive(pid)).toBe(false)
  // The stream it was watching hears that the terminal is gone.
  let rest = ''
  while (!rest.includes('event: closed')) {
    const { value, done } = await stream.reader.read()
    if (done) break
    rest += new TextDecoder().decode(value)
  }
  expect(rest).toContain(`"type":"closed","id":"${shell.id}"`)
  await stream.reader.cancel()
  expect((await json(await call(`${base}/shells`, cookie))).shells).toEqual([])
})

test('large bodies cross the link in chunks both ways', async () => {
  const cookie = await pair()
  const id = await joinAndConnect(cookie)
  const base = `/api/terminals/${id}`
  const { projects } = await json(await call(`${base}/projects`, cookie))
  const sessionId = (await json(await call(`${base}/sessions`, cookie, { body: { projectId: projects[0].id } })))
    .session.id
  faux.setResponses([fauxAssistantMessage('Got it.')])

  const bytes = randomBytes(700_000)
  const sent = await call(`${base}/sessions/${sessionId}/messages`, cookie, {
    body: {
      content: 'look',
      model: MODEL,
      images: [{ mimeType: 'image/png', data: bytes.toString('base64'), name: 'big.png' }],
    },
  })
  expect(sent.status).toBe(202)
  const attachment = (await json(sent)).userMessage.attachments[0]
  expect(attachment.size).toBe(bytes.length)

  await settled(base, cookie, sessionId)

  const download = await call(`${base}/attachments/${attachment.id}`, cookie)
  expect(download.status).toBe(200)
  expect(download.headers.get('content-type')).toBe('image/png')
  expect(Buffer.from(await download.arrayBuffer()).equals(bytes)).toBe(true)
})

test('an offline terminal answers 503, and the link comes back on its own when the hub returns', async () => {
  const cookie = await pair()
  const id = await joinAndConnect(cookie)
  const port = server.port!
  const events = await readStream(await call('/api/events', cookie), (text) => text.includes('event: hello'))
  await events.finished

  server.stop(true)
  await until(
    () => statuses.at(-1),
    (status) => status === 'offline' || status === 'connecting',
    'the terminal to notice',
  )
  await until(
    () => gateway.online(id),
    (online) => !online,
    'the hub to notice',
  )
  const offline = await gateway.app.request(`/api/terminals/${id}/sessions`, { headers: { cookie } })
  expect(offline.status).toBe(503)
  expect((await json(offline)).error).toBe('Mac is offline.')

  server = serve(port)
  await until(() => gateway.online(id), Boolean, 'the terminal to reconnect')
  expect((await call(`/api/terminals/${id}/sessions`, cookie)).status).toBe(200)
  const { terminals } = await json(await call('/api/terminals', cookie))
  expect(terminals[0].online).toBe(true)
})

test('removing a terminal closes its link for good', async () => {
  const cookie = await pair()
  const id = await joinAndConnect(cookie)
  const hubEvents = await readStream(await call('/api/events', cookie), (text) => text.includes('event: terminals'))

  const removed = await call(`/api/terminals/${id}`, cookie, { method: 'DELETE' })
  expect(removed.status).toBe(200)
  await until(
    () => statuses.at(-1),
    (status) => status === 'removed',
    'the terminal to stop',
  )
  expect((await hubEvents.finished).text).toContain('event: terminals')
  expect((await call(`/api/terminals/${id}/sessions`, cookie)).status).toBe(404)
  await Bun.sleep(200)
  expect(gateway.online(id)).toBe(false)
})

test('a notification from a terminal goes out from the hub with the terminal id', async () => {
  const cookie = await pair()
  const id = await joinAndConnect(cookie)
  link!.notify({ title: 'Build', body: 'It passed.', sessionId: 'sess_1', tag: 'sess_1' })
  const [message] = await until(
    () => notified,
    (list) => list.length === 1,
    'the notification',
  )
  expect(message).toEqual({ title: 'Build', body: 'It passed.', sessionId: 'sess_1', tag: 'sess_1', terminalId: id })
})

test('revoking a device cuts the streams it had open through the hub', async () => {
  const laptop = await pair('Laptop')
  const phone = await pair('Phone')
  const id = await joinAndConnect(laptop)
  const stream = await readStream(await call(`/api/terminals/${id}/events`, phone), () => false)
  await Bun.sleep(100)
  expect(stream.text()).toContain('event: hello')

  const { devices } = await json(await call('/api/devices', laptop))
  const phoneId = devices.find((device: { label: string }) => device.label === 'Phone').id
  expect((await call(`/api/devices/${phoneId}`, laptop, { method: 'DELETE' })).status).toBe(200)
  expect((await stream.finished).ended).toBe(true)
  expect((await call(`/api/terminals/${id}/sessions`, phone)).status).toBe(401)
})

test('an admin action on a terminal needs the code that terminal prints, and webhooks are checked there', async () => {
  const cookie = await pair('Phone')
  const id = await joinAndConnect(cookie)
  const base = `/api/terminals/${id}`
  const { projects } = await json(await call(`${base}/projects`, cookie))
  const sessionId = (await json(await call(`${base}/sessions`, cookie, { body: { projectId: projects[0].id } })))
    .session.id

  // Requests through the hub are never "this machine", so the terminal asks for its own code.
  const body = { sessionId, name: 'CI' }
  const asked = await call(`${base}/webhooks`, cookie, { body })
  expect(asked.status).toBe(403)
  const { challenge } = await json(asked)
  expect(terminalCodes).toHaveLength(1)
  expect(adminCodes).toHaveLength(0)
  expect(terminalCodes[0]).toMatchObject({ device: 'Phone' })
  const created = await call(`${base}/webhooks`, cookie, {
    body,
    headers: { 'x-agent-desk-admin-challenge': challenge.id, 'x-agent-desk-admin-code': terminalCodes[0]!.code },
  })
  expect(created.status).toBe(201)
  const { webhook, secret } = await json(created)

  const unsigned = await call(`${base}/hooks/${webhook.id}`, null, { body: { status: 'failed' } })
  expect(unsigned.status).toBe(401)
  const signed = await call(`${base}/hooks/${webhook.id}`, null, {
    body: { status: 'failed' },
    headers: { authorization: `Bearer ${secret}` },
  })
  expect(signed.status).toBe(202)
})

test('the hub serves the built web app with the right types and never outside its folder', async () => {
  const web = join(dir, 'web')
  mkdirSync(join(web, 'assets'), { recursive: true })
  writeFileSync(join(web, 'index.html'), '<!doctype html><title>desk</title>')
  writeFileSync(join(web, 'sw.js'), 'self.addEventListener("push", () => {})')
  writeFileSync(join(web, 'assets', 'app-1.js'), 'console.log(1)')
  writeFileSync(join(dir, 'secret.txt'), 'not for the web')
  const withWeb = createGateway({ dataDir: join(dir, 'hub-web'), webDir: web })
  try {
    const get = (path: string) => withWeb.app.request(path)
    const worker = await get('/sw.js')
    // A service worker registers only when served as JavaScript.
    expect(worker.headers.get('content-type')).toBe('text/javascript; charset=utf-8')
    expect(worker.headers.get('cache-control')).toBe('no-cache')
    const asset = await get('/assets/app-1.js')
    expect(asset.headers.get('cache-control')).toContain('immutable')
    const route = await get('/settings/devices')
    expect(route.headers.get('content-type')).toBe('text/html; charset=utf-8')
    expect(await route.text()).toContain('<title>desk</title>')
    for (const path of ['/../secret.txt', '/%2e%2e/secret.txt', '/assets/../../secret.txt']) {
      expect(await (await get(path)).text()).not.toContain('not for the web')
    }
    // API paths never fall back to the page.
    const api = await get('/api/nothing')
    expect(api.status).toBe(401)
    expect(api.headers.get('content-type')).toContain('application/json')
  } finally {
    withWeb.close()
  }
})
