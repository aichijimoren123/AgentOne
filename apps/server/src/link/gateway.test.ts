import { afterEach, beforeEach, expect, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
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
import type { PasswordResetNotice } from '../auth/account-auth.ts'
import { createApp } from '../app.ts'
import { isAlive, listDescendants } from '../shells/process-tree.ts'
import { createGateway, type Gateway } from './gateway.ts'
import { createTerminal } from './terminal-store.ts'
import { DEVICE_HEADER, encodeDevice } from './protocol.ts'
import type { PushMessage } from '../push/push.ts'
import type { GitHubFetch } from '../github/github-api.ts'
import { startOAuthServer } from '../fixtures/oauth-mcp-server.ts'
import {
  bindWithCode,
  connectToHub,
  loadLinkConfig,
  mcpOAuthCallbackUrl,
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
let resetCodes: PasswordResetNotice[]
/** Admin codes the terminal printed on its own console. */
let terminalCodes: AdminCodeNotice[]
/** The hub redirect for MCP sign-ins, known once the terminal has joined, as `index.ts` reads it from link.json. */
let terminalCallback: string | null
/** Requests to the fake GitHub: who made it (the hub or the terminal), the path, and the token it carried. */
let githubCalls: { from: 'hub' | 'terminal'; path: string; token: string | null }[]

/** A GitHub that links an account through the device flow and lists one pull request on `feature/pr`. */
function fakeGitHub(from: 'hub' | 'terminal'): GitHubFetch {
  return async (input, init) => {
    const url = new URL(input)
    const token = new Headers(init?.headers).get('authorization')
    githubCalls.push({ from, path: `${url.pathname}${url.search}`, token })
    if (url.pathname === '/login/device/code') {
      return Response.json({
        device_code: 'dev',
        user_code: 'ABCD-1234',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      })
    }
    if (url.pathname === '/login/oauth/access_token')
      return Response.json({
        access_token: 'ghu_account',
        expires_in: 28800,
        refresh_token: 'ghr_account',
        refresh_token_expires_in: 15897600,
      })
    if (url.pathname === '/user') return Response.json({ id: 7, login: 'octo', avatar_url: null })
    if (url.pathname === '/user/installations') return Response.json({ total_count: 1 })
    if (url.pathname === '/repos/acme/app/pulls') {
      return Response.json([
        {
          number: 9,
          title: 'PR from the hub',
          html_url: 'https://github.com/acme/app/pull/9',
          state: 'open',
          merged_at: null,
          draft: false,
          head: { ref: 'feature/pr' },
          base: { ref: 'main' },
        },
      ])
    }
    return Response.json({ message: 'Not Found' }, { status: 404 })
  }
}

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-hub-'))
  workspace = join(dir, 'workspace')
  mkdirSync(workspace)
  writeFileSync(join(workspace, 'notes.txt'), 'first line\nsecond line\n')
  notified = []
  adminCodes = []
  resetCodes = []
  terminalCodes = []
  terminalCallback = null
  statuses = []
  link = null
  githubCalls = []
  gateway = createGateway({
    dataDir: join(dir, 'hub'),
    onNotify: (message) => notified.push(message),
    onAdminCode: (notice) => adminCodes.push(notice),
    onPasswordResetCode: (notice) => resetCodes.push(notice),
    githubFetch: fakeGitHub('hub'),
    githubApp: { clientId: 'Iv1.test', clientSecret: null, slug: 'agent-desk' },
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
    mcpOAuthCallbackUrl: () => terminalCallback,
    notify: (message) => link?.notify(message),
    onAdminCode: (notice) => terminalCodes.push(notice),
    githubFetch: fakeGitHub('terminal'),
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
  let response = await fetch(`${hubUrl}/auth/register`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email: 'owner@example.com', password: 'correct-horse-battery', label }),
  })
  if (response.status === 403) {
    response = await fetch(`${hubUrl}/auth/login`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'correct-horse-battery', label }),
    })
  }
  expect(response.ok).toBe(true)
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

async function joinAndConnect(cookie: string, options: { through?: string; bodyTimeoutMs?: number } = {}) {
  const config = await joinHub(cookie)
  link = connectToHub({
    hub: options.through ?? config.hub,
    bodyTimeoutMs: options.bodyTimeoutMs,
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

function upload(base: string, cookie: string, bytes: Uint8Array<ArrayBuffer>) {
  return fetch(`${hubUrl}${base}/uploads`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'video/mp4', 'x-file-name': 'demo.mp4' },
    body: bytes,
  })
}

/** A way to the hub whose hub → terminal direction carries about this many bytes a second. */
async function slowLine(bytesPerSecond: number) {
  const sockets = new Set<Socket>()
  const proxy = createServer((near) => {
    const far = connect(server.port!, '127.0.0.1')
    near.pipe(far)
    far.on('data', (data: Buffer) => {
      far.pause()
      near.write(data)
      setTimeout(() => far.resume(), (data.length / bytesPerSecond) * 1000)
    })
    for (const socket of [near, far]) {
      sockets.add(socket)
      socket.on('error', () => {})
      socket.on('close', () => {
        near.destroy()
        far.destroy()
      })
    }
  })
  await new Promise<void>((ready) => proxy.listen(0, '127.0.0.1', ready))
  return {
    url: `http://127.0.0.1:${(proxy.address() as AddressInfo).port}`,
    close: () => {
      for (const socket of sockets) socket.destroy()
      proxy.close()
    },
  }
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

test('hub auth status carries the profile with the host list once signed in', async () => {
  expect((await json(await call('/auth/status', null))).me).toBeUndefined()
  const cookie = await pair()
  await joinAndConnect(cookie)
  const status = await json(await call('/auth/status', cookie))
  expect(status).toMatchObject({ authenticated: true, mode: 'hub' })
  // Same body as /auth/me, apart from `lastSeenAt`, which each request moves forward.
  const me = await json(await call('/auth/me', cookie))
  expect(status.me).toMatchObject({ user: me.user, mode: 'hub' })
  expect(status.me.session.id).toBe(me.session.id)
  expect(status.me.terminals.map((t: { id: string; online: boolean }) => [t.id, t.online])).toEqual(
    me.terminals.map((t: { id: string; online: boolean }) => [t.id, t.online]),
  )
  expect(status.me.terminals).toHaveLength(1)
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

test('a file uploads through the hub with its name, and downloads with its safety headers', async () => {
  const cookie = await pair('Phone')
  const id = await joinAndConnect(cookie)
  const base = `/api/terminals/${id}`

  const created = await fetch(`${hubUrl}${base}/uploads`, {
    method: 'POST',
    headers: { cookie, 'content-type': 'text/html', 'x-file-name': encodeURIComponent('页面.html') },
    body: '<p>hi</p>',
  })
  expect(created.status).toBe(201)
  const { upload, images } = await json(created)
  expect(upload).toMatchObject({ name: '页面.html', size: 9, mimeType: 'text/html' })
  // The browser learns that messages may name uploaded images, and how long each half of the way took.
  expect(images).toBe(true)
  expect(created.headers.get('server-timing')).toMatch(/^hub-receive;dur=\d+, hub-relay;dur=\d+$/)

  const file = await call(`${base}/attachments/${upload.id}`, cookie)
  expect(file.status).toBe(200)
  expect(await file.text()).toBe('<p>hi</p>')
  expect(file.headers.get('content-disposition')).toStartWith('attachment;')
  expect(file.headers.get('content-security-policy')).toBe('sandbox')
  expect(file.headers.get('x-content-type-options')).toBe('nosniff')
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

test('only the uploading session sees the bytes the terminal has received, before the upload finishes', async () => {
  const phone = await pair('Phone')
  const laptop = await pair('Laptop')
  const slow = await slowLine(1024 * 1024)
  try {
    const id = await joinAndConnect(phone, { through: slow.url })
    const base = `/api/terminals/${id}`
    // online is set at WebSocket open; the terminal advertises its capabilities in the following hello.
    await until(
      async () => (await json(await call('/api/terminals', phone))).terminals[0].uploadProgress,
      (enabled) => enabled === true,
      'the terminal to advertise upload receipts',
    )
    // A rename after the upload marks the end of the events on both streams.
    const watch = async (cookie: string) =>
      readStream(await call('/api/events', cookie), (text) => text.includes('event: terminals'))
    const mine = await watch(phone)
    const other = await watch(laptop)
    try {
      let finished = false
      // This whole body fits in the hub's socket buffer. Enqueueing it isn't progress on the slow line.
      const body = randomBytes(1024 * 1024)
      const sending = fetch(`${hubUrl}${base}/uploads`, {
        method: 'POST',
        headers: { cookie: phone, 'x-file-name': 'photo.bin', 'x-upload-progress-id': 'attempt-1' },
        body,
      }).finally(() => (finished = true))
      await until(mine.text, (text) => text.includes('event: upload-progress'), 'a receipt from the terminal')
      expect(finished).toBe(false)
      const response = await sending
      expect(response.status).toBe(201)
      expect((await json(response)).upload.size).toBe(body.length)
      // An ordinary upload on the same link opts out.
      expect((await upload(base, phone, randomBytes(64 * 1024))).status).toBe(201)
      await call(base, phone, { method: 'PATCH', body: { label: 'Renamed' } })
      const { text } = await mine.finished
      const receipts = [...text.matchAll(/event: upload-progress\ndata: (.+)/g)].map((match) => JSON.parse(match[1]!))
      expect(receipts.length).toBeGreaterThan(1)
      let previous = 0
      for (const receipt of receipts) {
        expect(receipt).toEqual({ type: 'upload-progress', id: 'attempt-1', received: expect.any(Number) })
        expect(receipt.received).toBeGreaterThan(previous)
        previous = receipt.received
      }
      expect(previous).toBe(body.length)
      expect((await other.finished).text).not.toContain('upload-progress')
    } finally {
      await mine.reader.cancel()
      await other.reader.cancel()
    }
  } finally {
    slow.close()
  }
}, 15_000)

/** An upload the test feeds by hand: what is sent so far, then `rest` for the remaining bytes. */
function uploadInTwo(
  base: string,
  cookie: string,
  bytes: Uint8Array<ArrayBuffer>,
  first: number,
  signal?: AbortSignal,
) {
  let rest = () => {}
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes.subarray(0, first))
      rest = () => {
        controller.enqueue(bytes.subarray(first))
        controller.close()
      }
    },
  })
  const response = fetch(`${hubUrl}${base}/uploads`, {
    method: 'POST',
    headers: { cookie, 'x-file-name': 'photo.bin', 'x-upload-progress-id': 'attempt-1' },
    body,
    signal,
  })
  return { response, rest: () => rest() }
}

test('an upload reaches the terminal while the browser is still sending it', async () => {
  const cookie = await pair()
  const base = `/api/terminals/${await joinAndConnect(cookie)}`
  const events = await readStream(await call('/api/events', cookie), () => false)
  const bytes = randomBytes(1024 * 1024)
  const sending = uploadInTwo(base, cookie, bytes, 512 * 1024)
  await until(events.text, (text) => text.includes('"received":524288'), 'the terminal to have the first half')
  sending.rest()
  const { upload: saved } = await json(await sending.response)
  const download = await call(`${base}/attachments/${saved.id}`, cookie)
  expect(Buffer.from(await download.arrayBuffer()).equals(bytes)).toBe(true)
  await events.reader.cancel()
})

test('an upload the browser drops halfway is never saved as if it were whole', async () => {
  const cookie = await pair()
  const base = `/api/terminals/${await joinAndConnect(cookie)}`
  const events = await readStream(await call('/api/events', cookie), () => false)
  const gone = new AbortController()
  const sending = uploadInTwo(base, cookie, randomBytes(1024 * 1024), 512 * 1024, gone.signal)
  await until(events.text, (text) => text.includes('"received":524288'), 'the terminal to have the first half')
  gone.abort()
  await expect(sending.response).rejects.toThrow()
  // The link goes on, and frames keep their order: anything saved of the first would be there before this one.
  const { upload: saved } = await json(await upload(base, cookie, randomBytes(64 * 1024)))
  expect(readdirSync(join(dir, 'terminal', 'attachments')).filter((name) => name.startsWith('att_'))).toEqual([
    saved.id,
  ])
  await events.reader.cancel()
})

test('a file far bigger than the socket buffers arrives whole through the hub', async () => {
  const cookie = await pair()
  const base = `/api/terminals/${await joinAndConnect(cookie)}`
  // Bun drops what goes over 16 MB waiting in a socket: this was cut short, and the upload always failed.
  const bytes = randomBytes(40 * 1024 * 1024)
  const sent = await upload(base, cookie, bytes)
  expect(sent.status).toBe(201)
  const { upload: saved } = await json(sent)
  expect(saved).toMatchObject({ name: 'demo.mp4', size: bytes.length })
  const download = await call(`${base}/attachments/${saved.id}`, cookie)
  expect(Buffer.from(await download.arrayBuffer()).equals(bytes)).toBe(true)
  expect(statuses.filter((status) => status === 'online')).toHaveLength(1)
}, 20_000)

test('on a slow line a big upload goes on past the timeout, and other requests are answered meanwhile', async () => {
  const slow = await slowLine(6 * 1024 * 1024)
  try {
    const cookie = await pair()
    const base = `/api/terminals/${await joinAndConnect(cookie, { through: slow.url, bodyTimeoutMs: 1_000 })}`
    let uploaded = false
    // About 2 s at this speed, twice the timeout for a body that stands still.
    const sending = upload(base, cookie, randomBytes(12 * 1024 * 1024)).finally(() => (uploaded = true))
    await Bun.sleep(300)
    expect((await call(`${base}/projects`, cookie)).status).toBe(200)
    expect(uploaded).toBe(false)
    expect((await sending).status).toBe(201)
  } finally {
    slow.close()
  }
}, 20_000)

test('a link lost in the middle of an upload fails it at once', async () => {
  const slow = await slowLine(1024 * 1024)
  try {
    const cookie = await pair()
    const base = `/api/terminals/${await joinAndConnect(cookie, { through: slow.url })}`
    const sending = upload(base, cookie, randomBytes(12 * 1024 * 1024))
    await Bun.sleep(300)
    link?.close()
    const failed = await sending
    expect(failed.status).toBe(502)
    expect((await json(failed)).error).toContain('went offline')
  } finally {
    slow.close()
  }
}, 20_000)

test('a link lost in the middle of a file sent in parts costs one part: the rest goes on once it is back', async () => {
  const cookie = await pair()
  const id = await joinAndConnect(cookie)
  const base = `/api/terminals/${id}/uploads/parts`
  const bytes = randomBytes(5 * 1024 * 1024)
  const half = 2 * 1024 * 1024
  const send = (path: string, offset: number, end: number) =>
    fetch(`${hubUrl}${path}?offset=${offset}`, {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/octet-stream' },
      body: bytes.subarray(offset, end),
    })
  const started = await call(base, cookie, { body: { name: 'demo.mp4', mimeType: 'video/mp4', size: bytes.length } })
  expect(started.status).toBe(201)
  const path = `${base}/${(await json(started)).id}`
  expect(await json(await send(path, 0, half))).toMatchObject({ received: half, upload: null })

  // The hub loses the terminal and comes back, as on a line that drops.
  const port = server.port!
  server.stop(true)
  await until(
    () => gateway.online(id),
    (online) => !online,
    'the hub to notice',
  )
  server = serve(port)
  await until(() => gateway.online(id), Boolean, 'the link to come back')

  expect(await json(await call(path, cookie))).toMatchObject({ received: half, upload: null })
  const last = await json(await send(path, half, bytes.length))
  expect(last).toMatchObject({ received: bytes.length, upload: { name: 'demo.mp4', mimeType: 'video/mp4' } })
  const download = await call(`/api/terminals/${id}/attachments/${last.upload.id}`, cookie)
  expect(Buffer.from(await download.arrayBuffer()).equals(bytes)).toBe(true)
  expect((await call(`${path}?offset=x`, cookie, { method: 'POST' })).status).toBe(400)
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

test('a notification from a terminal goes out from the hub with the terminal id and its kind', async () => {
  const cookie = await pair()
  const id = await joinAndConnect(cookie)
  link!.notify({ kind: 'finished', title: 'Build', body: 'It passed.', sessionId: 'sess_1', tag: 'session:sess_1' })
  const [message] = await until(
    () => notified,
    (list) => list.length === 1,
    'the notification',
  )
  expect(message).toEqual({
    kind: 'finished',
    title: 'Build',
    body: 'It passed.',
    sessionId: 'sess_1',
    tag: 'session:sess_1',
    terminalId: id,
  })
})

test('a notification from an older terminal, with no kind, counts as a wake', async () => {
  const cookie = await pair()
  await joinAndConnect(cookie)
  // A terminal that has not been updated sends no `kind` field at all.
  link!.notify({ title: 'Build', body: 'It passed.' } as never)
  const [message] = await until(
    () => notified,
    (list) => list.length === 1,
    'the notification',
  )
  expect(message).toMatchObject({ kind: 'wake', title: 'Build' })
})

test('revoking a session cuts the streams it had open through the hub', async () => {
  const laptop = await pair('Laptop')
  const phone = await pair('Phone')
  const id = await joinAndConnect(laptop)
  const stream = await readStream(await call(`/api/terminals/${id}/events`, phone), () => false)
  await Bun.sleep(100)
  expect(stream.text()).toContain('event: hello')

  const { sessions } = await json(await call('/auth/sessions', laptop))
  const phoneId = sessions.find((item: { label: string }) => item.label === 'Phone').id
  expect((await call(`/auth/sessions/${phoneId}`, laptop, { method: 'DELETE' })).status).toBe(200)
  expect((await stream.finished).ended).toBe(true)
  expect((await call(`/api/terminals/${id}/sessions`, phone)).status).toBe(401)
})

test('an admin action on a terminal through the hub needs no code, and webhooks are checked there', async () => {
  const cookie = await pair('Phone')
  const id = await joinAndConnect(cookie)
  const base = `/api/terminals/${id}`
  const { projects } = await json(await call(`${base}/projects`, cookie))
  const sessionId = (await json(await call(`${base}/sessions`, cookie, { body: { projectId: projects[0].id } })))
    .session.id

  // Requests through the hub are never "this machine", and still need no code: the terminal was bound,
  // and binding is the only place Agent Desk asks for one.
  const body = { sessionId, name: 'CI' }
  const created = await call(`${base}/webhooks`, cookie, { body })
  expect(created.status).toBe(201)
  expect(terminalCodes).toHaveLength(0)
  expect(adminCodes).toHaveLength(0)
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
    // API and auth paths never fall back to the page.
    const api = await get('/api/nothing')
    expect(api.status).toBe(401)
    expect(api.headers.get('content-type')).toContain('application/json')
  } finally {
    withWeb.close()
  }
})

test('first owner registration absorbs already-joined unowned terminals and closes further registration', async () => {
  const existingToken = randomBytes(32).toString('base64url')
  const existing = createTerminal(gateway.db, {
    userId: null,
    label: 'ALBERTMO-MC1',
    platform: 'darwin-arm64',
    version: '0.9.1',
    token: existingToken,
  })

  // Pre-migration connected terminal stays online and becomes owned by the first registrant.
  link = connectToHub({
    hub: hubUrl,
    token: existingToken,
    fetch: (request) => terminal.app.fetch(request),
    label: 'ALBERTMO-MC1',
    platform: 'darwin-arm64',
    version: '0.9.1',
    minDelayMs: 30,
    maxDelayMs: 120,
  })
  await until(() => gateway.online(existing.id), Boolean, 'pre-existing terminal to connect')

  const registered = await call('/auth/register', null, {
    body: { email: 'albert@example.com', password: 'correct-horse-battery', label: 'Safari on Mac' },
  })
  expect(registered.status).toBe(201)
  const payload = await json(registered)
  expect(payload.absorbedTerminals).toBe(1)
  expect(payload.terminals).toHaveLength(1)
  expect(payload.terminals[0]).toMatchObject({ id: existing.id, label: 'ALBERTMO-MC1', online: true })

  const cookie = (registered.headers.get('set-cookie') ?? '').split(';')[0]!
  const res = await call('/auth/register', null, {
    body: { email: 'other@example.com', password: 'password123' },
  })
  expect(res.status).toBe(403)
  expect((await call(`/api/terminals/${existing.id}/projects`, cookie)).status).toBe(200)

  // Once an owner exists, an unowned terminal record cannot open a WS link.
  const orphanToken = randomBytes(32).toString('base64url')
  createTerminal(gateway.db, {
    userId: null,
    label: 'Orphan',
    platform: 'linux',
    version: '0.9.1',
    token: orphanToken,
  })
  const upgrade = await fetch(`${hubUrl}/api/link`, {
    headers: {
      connection: 'Upgrade',
      upgrade: 'websocket',
      'sec-websocket-version': '13',
      'sec-websocket-key': 'dGhlIHNhbXBsZSBub25jZQ==',
      authorization: `Bearer ${orphanToken}`,
    },
  })
  expect(upgrade.status).toBe(401)
})

test('hub-initiated --code bind flow issues one-time codes, saves 0600 config, and updates online status', async () => {
  const cookie = await pair('Laptop')

  expect((await call('/api/terminals/bind-code', null, { body: {} })).status).toBe(401)
  const created = await call('/api/terminals/bind-code', cookie, { body: { label: 'Studio Mac' } })
  expect(created.status).toBe(201)
  const bind = await json(created)
  expect(bind.code).toMatch(/^[A-Z0-9]{4}-[A-Z0-9]{4}$/)
  expect(bind.hubUrl).toBe('https://xbots.now')
  expect(bind.command).toBe(`bun apps/server/src/index.ts terminal join https://xbots.now --code ${bind.code}`)

  // Browser origins cannot exchange bind codes directly.
  expect(
    (
      await call('/api/link/bind', null, {
        body: { code: bind.code, label: 'Evil' },
        headers: { origin: 'https://evil.example' },
      })
    ).status,
  ).toBe(403)

  const bound = await bindWithCode({
    hub: hubUrl,
    code: bind.code.toLowerCase().replace('-', ''),
    label: 'Ignored fallback name',
    platform: 'darwin-arm64',
    version: '0.9.1',
  })
  expect(bound.label).toBe('Studio Mac')

  const configDir = join(dir, 'saved-0600')
  saveLinkConfig(configDir, { hub: bound.hub, terminalId: bound.terminalId, token: bound.token })
  expect(statSync(join(configDir, 'link.json')).mode & 0o777).toBe(0o600)
  expect(loadLinkConfig(configDir)).toEqual({ hub: hubUrl, terminalId: bound.terminalId, token: bound.token })

  // Bind codes are strictly single-use.
  await expect(
    bindWithCode({ hub: hubUrl, code: bind.code, label: 'Replay', platform: 'darwin', version: '0.9.1' }),
  ).rejects.toThrow()

  // Host appears immediately as offline until outbound WS opens, then transitions to online.
  let listed = await json(await call('/api/terminals', cookie))
  expect(listed.terminals).toHaveLength(1)
  expect(listed.terminals[0]).toMatchObject({ id: bound.terminalId, label: 'Studio Mac', online: false })

  link = connectToHub({
    hub: hubUrl,
    token: bound.token,
    fetch: (request) => terminal.app.fetch(request),
    label: 'Studio Mac',
    platform: 'darwin-arm64',
    version: '0.9.1',
    minDelayMs: 30,
    maxDelayMs: 120,
  })
  await until(() => gateway.online(bound.terminalId), Boolean, 'bound host to come online')

  listed = await json(await call('/api/terminals', cookie))
  expect(listed.terminals[0]).toMatchObject({ id: bound.terminalId, label: 'Studio Mac', online: true })

  // Host can be renamed and reflects immediately in list.
  const renamed = await call(`/api/terminals/${bound.terminalId}`, cookie, {
    method: 'PATCH',
    body: { label: 'Mac Studio' },
  })
  expect(renamed.status).toBe(200)
  expect((await json(renamed)).terminal).toMatchObject({ id: bound.terminalId, label: 'Mac Studio', online: true })
})

test('full access on an already-bound host skips the terminal code; binding a new host still needs one', async () => {
  const laptop = await pair('Laptop')
  const phone = await pair('Phone')

  // First bind still requires the one-time machine confirmation. Login alone cannot invent a host.
  expect((await call('/api/terminals/bind-code', null, { body: {} })).status).toBe(401)
  const issued = await call('/api/terminals/bind-code', laptop, { body: { label: 'Studio Mac' } })
  expect(issued.status).toBe(201)
  const bind = await json(issued)
  expect(bind.command).toContain('--code ')
  await expect(
    bindWithCode({ hub: hubUrl, code: 'AAAA-AAAA', label: 'Nope', platform: 'darwin', version: 'test' }),
  ).rejects.toThrow()

  const bound = await bindWithCode({
    hub: hubUrl,
    code: bind.code,
    label: 'Studio Mac',
    platform: 'darwin',
    version: 'test',
  })
  await expect(
    bindWithCode({ hub: hubUrl, code: bind.code, label: 'Replay', platform: 'darwin', version: 'test' }),
  ).rejects.toThrow()

  link = connectToHub({
    hub: hubUrl,
    token: bound.token,
    fetch: (request) => terminal.app.fetch(request),
    label: 'Studio Mac',
    platform: 'darwin',
    version: 'test',
    minDelayMs: 30,
    maxDelayMs: 120,
  })
  await until(() => gateway.online(bound.terminalId), Boolean, 'bound host to come online')

  const base = `/api/terminals/${bound.terminalId}`
  const { projects } = await json(await call(`${base}/projects`, phone))
  // A second signed-in client, not the machine, grants Full access with no terminal code.
  const created = await call(`${base}/sessions`, phone, {
    body: { projectId: projects[0].id, approvalMode: 'full' },
  })
  expect(created.status).toBe(201)
  const createdBody = await json(created)
  const sessionId = createdBody.session.id as string
  expect(createdBody.session.approvalMode).toBe('full')
  expect(terminalCodes).toHaveLength(0)

  const lowered = await call(`${base}/sessions/${sessionId}`, phone, {
    method: 'PATCH',
    body: { approvalMode: 'ask' },
  })
  expect(lowered.status).toBe(200)
  const raised = await call(`${base}/sessions/${sessionId}`, laptop, {
    method: 'PATCH',
    body: { approvalMode: 'full' },
  })
  expect(raised.status).toBe(200)
  expect((await json(raised)).session.approvalMode).toBe('full')
  expect(terminalCodes).toHaveLength(0)

  // Unsigned clients still cannot reach the host. Approve for me needs no code either.
  expect(
    (await call(`${base}/sessions`, null, { body: { projectId: projects[0].id, approvalMode: 'full' } })).status,
  ).toBe(401)
  const back = await call(`${base}/sessions/${sessionId}`, phone, {
    method: 'PATCH',
    body: { approvalMode: 'ask' },
  })
  expect(back.status).toBe(200)
  const auto = await call(`${base}/sessions/${sessionId}`, phone, {
    method: 'PATCH',
    body: { approvalMode: 'auto' },
  })
  expect(auto.status).toBe(200)
  expect((await json(auto)).session.approvalMode).toBe('auto')
  expect(terminalCodes).toHaveLength(0)
  expect(adminCodes).toHaveLength(0)
})

test('expired bind codes and repeated wrong bind attempts are rejected', async () => {
  const cookie = await pair()
  const created = await json(await call('/api/terminals/bind-code', cookie, { body: {} }))
  gateway.db.query('UPDATE terminal_bind_codes SET expires_at = ? WHERE id = ?').run(Date.now() - 1_000, created.id)
  // Expired codes also count toward the brute-force window.
  expect((await call('/api/link/bind', null, { body: { code: created.code, label: 'Late' } })).status).toBe(401)

  const valid = await json(await call('/api/terminals/bind-code', cookie, { body: {} }))
  for (let i = 0; i < 8; i += 1) {
    expect((await call('/api/link/bind', null, { body: { code: 'AAAA-AAAA', label: 'Guess' } })).status).toBe(401)
  }
  const locked = await call('/api/link/bind', null, { body: { code: 'AAAA-AAAA', label: 'Guess' } })
  expect(locked.status).toBe(429)
  // Valid pending codes were cleared by brute-force protection.
  expect((await call('/api/link/bind', null, { body: { code: valid.code, label: 'After lock' } })).status).toBe(401)
})

test('hub sets Secure cookies for publicUrl https://xbots.now and scopes terminal access by owner', async () => {
  const xbots = createGateway({
    dataDir: join(dir, 'hub-xbots'),
    publicUrl: 'https://xbots.now',
    onPasswordResetCode: (notice) => resetCodes.push(notice),
  })
  try {
    expect((await xbots.app.request('/api/terminals')).status).toBe(401)
    expect(
      (await xbots.app.request('/api/terminals', { headers: { cookie: 'agent_desk_token=old-pair' } })).status,
    ).toBe(401)

    const registered = await xbots.app.request('/auth/register', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@xbots.now', password: 'correct-horse-battery' }),
    })
    expect(registered.status).toBe(201)
    const setCookie = registered.headers.getSetCookie?.()[0] ?? registered.headers.get('set-cookie') ?? ''
    expect(setCookie).toContain('HttpOnly')
    expect(setCookie).toContain('Secure')
    expect(setCookie).toContain('SameSite=Lax')
    const cookie = setCookie.split(';')[0]!

    const bindRes = await xbots.app.request('/api/terminals/bind-code', {
      method: 'POST',
      headers: { cookie, 'content-type': 'application/json' },
      body: JSON.stringify({}),
    })
    expect(bindRes.status).toBe(201)
    const bindData = await json(bindRes)
    expect(bindData.hubUrl).toBe('https://xbots.now')
    expect(bindData.command).toContain('https://xbots.now --code ')

    // Terminals owned by another user are invisible and unreachable to the current user.
    xbots.db
      .query(`INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, 'owner', ?)`)
      .run('usr_other', 'other@xbots.now', 'hash', Date.now())
    const foreign = createTerminal(xbots.db, {
      userId: 'usr_other',
      label: 'Foreign Mac',
      platform: 'darwin',
      version: '0.9.1',
      token: randomBytes(32).toString('base64url'),
    })
    expect((await json(await xbots.app.request('/api/terminals', { headers: { cookie } }))).terminals).toEqual([])
    expect(
      (
        await xbots.app.request(`/api/terminals/${foreign.id}`, {
          method: 'PATCH',
          headers: { cookie, 'content-type': 'application/json' },
          body: JSON.stringify({ label: 'Stolen' }),
        })
      ).status,
    ).toBe(404)
    expect(
      (
        await xbots.app.request(`/api/terminals/${foreign.id}`, {
          method: 'DELETE',
          headers: { cookie },
        })
      ).status,
    ).toBe(404)
    expect((await xbots.app.request(`/api/terminals/${foreign.id}/projects`, { headers: { cookie } })).status).toBe(404)

    // Password reset request emits code via callback, never HTTP, and resets once.
    const reqReset = await xbots.app.request('/auth/password-reset/request', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@xbots.now' }),
    })
    expect(reqReset.status).toBe(202)
    expect(resetCodes).toHaveLength(1)
    const resetRes = await xbots.app.request('/auth/password-reset', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: 'owner@xbots.now',
        code: resetCodes[0]!.code,
        newPassword: 'reset-strong-password',
      }),
    })
    expect(resetRes.status).toBe(200)
    expect((await xbots.app.request('/auth/me', { headers: { cookie } })).status).toBe(401)
  } finally {
    xbots.close()
  }
})

test('large compressible JSON responses cross the hub link transparently via binary+gzip and disconnect fails inflight cleanly', async () => {
  const cookie = await pair('Laptop')
  const id = await joinAndConnect(cookie)
  const base = `/api/terminals/${id}`
  const { projects } = await json(await call(`${base}/projects`, cookie))
  const sessionId = (await json(await call(`${base}/sessions`, cookie, { body: { projectId: projects[0].id } })))
    .session.id as string

  // Seed enough messages (> 20KB JSON) to exercise binary chunking + gzip compression over the hub link.
  const { insertMessage } = await import('../chat/session-store.ts')
  for (let i = 0; i < 30; i++) {
    insertMessage(terminal.db, {
      sessionId,
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `Remote history item ${i}: ` + 'payload-segment-'.repeat(40),
      status: 'complete',
    })
  }

  const fullRes = await call(`${base}/sessions/${sessionId}/messages`, cookie)
  expect(fullRes.status).toBe(200)
  expect(fullRes.headers.get('content-type')).toContain('application/json')
  const fullData = await json(fullRes)
  expect(fullData.messages).toHaveLength(30)
  expect(fullData.messages[29].content).toContain('Remote history item 29:')

  // Paged summary over the hub link returns compact summarized page cleanly.
  const pagedRes = await call(`${base}/sessions/${sessionId}/messages?limit=5&view=summary`, cookie)
  expect(pagedRes.status).toBe(200)
  const pagedData = await json(pagedRes)
  expect(pagedData.messages).toHaveLength(5)
  expect(pagedData.page.nextCursor).toBeTruthy()
  expect(pagedData.messages[0].truncated).toBe(true)

  // Closing the terminal link immediately fails requests instead of hanging.
  link!.close()
  await until(() => !gateway.online(id), Boolean, 'terminal offline after close')
  expect((await call(`${base}/sessions`, cookie)).status).toBe(503)
})

test("a host reads a chat's pull request with the account's GitHub, linked on the hub and never stored on the host", async () => {
  // The terminal's project folder is a repository on a branch with a pull request.
  const git = (...args: string[]) =>
    Bun.spawnSync(['git', ...args], {
      cwd: workspace,
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'T',
        GIT_AUTHOR_EMAIL: 't@e.c',
        GIT_COMMITTER_NAME: 'T',
        GIT_COMMITTER_EMAIL: 't@e.c',
      },
    })
  git('init', '-q', '-b', 'main')
  git('add', '-A')
  git('-c', 'commit.gpgsign=false', 'commit', '-q', '-m', 'first')
  git('checkout', '-q', '-b', 'feature/pr')
  git('remote', 'add', 'origin', 'git@github.com:acme/app.git')

  const cookie = await pair()
  const terminalId = await joinAndConnect(cookie)
  const base = `/api/terminals/${terminalId}`
  const project = (await json(await call(`${base}/projects`, cookie))).projects[0]
  const session = (
    await json(await call(`${base}/sessions`, cookie, { body: { projectId: project.id, approvalMode: 'full' } }))
  ).session

  // Before linking: the host has no token, so it does not ask GitHub.
  const before = await json(await call(`${base}/sessions/${session.id}/pull-requests`, cookie))
  expect(before.unavailable).toContain('Connect GitHub')
  expect(githubCalls.filter((item) => item.from === 'terminal')).toEqual([])

  // Link GitHub on the hub, with a code typed on github.com.
  expect((await json(await call('/auth/github', cookie))).available).toBe(true)
  expect((await json(await call('/auth/github/device', cookie, { body: {} }))).userCode).toBe('ABCD-1234')
  const linked = await json(await call('/auth/github/device/poll', cookie, { body: {} }))
  expect(linked).toMatchObject({ status: 'linked', account: { linked: true, login: 'octo', installations: 1 } })

  // Now the host reads it with the account's token, which the hub sent along.
  const after = await json(await call(`${base}/sessions/${session.id}/pull-requests?fresh=1`, cookie))
  expect(after.unavailable).toBeUndefined()
  expect(after.pullRequests.map((item: { number: number; source: string }) => [item.number, item.source])).toEqual([
    [9, 'branch'],
  ])
  const asked = githubCalls.filter((item) => item.from === 'terminal')
  expect(asked.length).toBeGreaterThan(0)
  expect(asked.every((item) => item.token === 'Bearer ghu_account')).toBe(true)

  // Nothing about GitHub was kept on the host, and other requests never carry the token.
  const hostDb = terminal.db
  expect(hostDb.query("SELECT COUNT(*) AS n FROM desk_settings WHERE key LIKE 'github%'").get()).toEqual({ n: 0 })
  expect(hostDb.query('SELECT COUNT(*) AS n FROM github_links').get()).toEqual({ n: 0 })

  // A browser cannot send its own token header to a host: the hub drops it.
  const forged = await call(`${base}/sessions/${session.id}/pull-requests?fresh=1`, cookie, {
    headers: {
      'x-agent-desk-github': Buffer.from(JSON.stringify({ token: 'ghu_forged', login: 'x' })).toString('base64url'),
    },
  })
  expect(forged.ok).toBe(true)
  expect(githubCalls.some((item) => item.token === 'Bearer ghu_forged')).toBe(false)

  // Disconnected on the hub: the host goes back to not asking.
  await call('/auth/github', cookie, { method: 'DELETE' })
  githubCalls = []
  const gone = await json(await call(`${base}/sessions/${session.id}/pull-requests?fresh=1`, cookie))
  expect(gone.unavailable).toContain('Connect GitHub')
  expect(githubCalls.filter((item) => item.from === 'terminal')).toEqual([])
  await settled(base, cookie, session.id).catch(() => {})
})

test('an MCP sign-in on a terminal comes back through the hub: no cookie, no paste, and a page when the host is away', async () => {
  const oauth = await startOAuthServer()
  try {
    mkdirSync(join(dir, 'pi-agent'), { recursive: true })
    writeFileSync(join(dir, 'pi-agent', 'mcp.json'), JSON.stringify({ mcpServers: { notes: { url: oauth.url } } }))
    const cookie = await pair()
    const id = await joinAndConnect(cookie)
    terminalCallback = mcpOAuthCallbackUrl({ hub: hubUrl, terminalId: id })
    const base = `/api/terminals/${id}`

    const started = await call(`${base}/plugins/mcp/notes/sign-in`, cookie, { body: {} })
    expect(started.status).toBe(200)
    const signIn = await json(started)
    expect(signIn.mode).toBe('callback')
    expect(signIn.redirectUrl).toBe(`${hubUrl}/api/terminals/${id}/plugins/mcp/oauth/callback`)
    expect(oauth.registrations[0]).toMatchObject({ client_name: 'Agent Desk', redirect_uris: [signIn.redirectUrl] })

    // The provider sends the browser to the hub. It carries no Agent Desk cookie.
    const location = (await fetch(signIn.authorizationUrl, { redirect: 'manual' })).headers.get('location')!
    expect(location.startsWith(signIn.redirectUrl)).toBe(true)
    const landed = await fetch(location)
    expect(landed.status).toBe(200)
    expect(landed.headers.get('content-type')).toContain('text/html')
    expect(landed.headers.get('cache-control')).toBe('no-store')
    expect(landed.headers.get('content-security-policy')).toContain("default-src 'none'")
    expect(await landed.text()).toContain('Connected to notes')
    expect((await json(await call(`${base}/plugins/mcp/sign-in/${signIn.id}`, cookie))).state).toBe('done')
    expect(oauth.tokenRequests).toHaveLength(1)
    // Nothing about the sign-in needed a code, and the hub kept nothing: the tokens are on the terminal.
    expect(terminalCodes).toHaveLength(0)
    expect(adminCodes).toHaveLength(0)

    // Only that path is open without a cookie: the rest of the terminal still needs a signed-in browser.
    expect((await call(`${base}/plugins/mcp`, null)).status).toBe(401)

    // A host this hub does not know, or one that is offline, still answers the browser with a page.
    const unknown = await fetch(`${hubUrl}/api/terminals/term_nope/plugins/mcp/oauth/callback?state=x&code=y`)
    expect(unknown.status).toBe(404)
    expect(await unknown.text()).toContain('not on this hub')
    link?.close()
    link = null
    await until(
      () => gateway.online(id),
      (online) => !online,
      'the terminal to go offline',
    )
    const away = await fetch(location)
    expect(away.status).toBe(503)
    expect(away.headers.get('content-type')).toContain('text/html')
    expect(await away.text()).toContain('is offline')
  } finally {
    await oauth.close()
  }
})
