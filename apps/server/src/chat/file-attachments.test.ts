import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { crc32, deflateSync } from 'node:zlib'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type FauxProviderHandle,
} from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from '../app.ts'
import { setPiSyncState } from './session-store.ts'
import type { MessageDTO, SessionDTO } from '../types.ts'

/**
 * Files sent with a message (docs/plan/file-attachments.md §4): copied into the chat's folder, named in a
 * footer pi gets with the text, shown as cards beside the text, and handed back when a queued message is.
 */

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
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-files-'))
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

test(
  'a file goes into the chat folder, pi reads its path, and the chat shows the text with a card',
  async () => {
    let seen = ''
    faux.setResponses([
      (context) => {
        seen = lastUser(context)
        return fauxAssistantMessage('Read it.')
      },
      fauxAssistantMessage('Second answer.'),
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    const pdf = await upload(cookie, 'report (final).pdf', 'application/pdf', '%PDF-1.7')
    const page = await upload(cookie, 'page.html', 'text/html', '<p>hi</p>')

    const sent = await post(
      `/api/sessions/${sessionId}/messages`,
      { content: 'Summarize these', model: MODEL, files: [pdf.id, page.id] },
      cookie,
    )
    expect(sent.status).toBe(202)
    const { userMessage } = (await sent.json()) as { userMessage: MessageDTO }
    expect(userMessage.content).toBe('Summarize these')
    expect(userMessage.attachments).toEqual([
      { ...pdf, path: `.agentone/attachments/${pdf.id}/report (final).pdf` },
      { ...page, path: `.agentone/attachments/${page.id}/page.html` },
    ])
    expect(readFileSync(join(workspace, `.agentone/attachments/${pdf.id}/report (final).pdf`), 'utf8')).toBe('%PDF-1.7')

    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
    expect(seen).toBe(
      [
        'Summarize these',
        '',
        '<attachments>',
        `- .agentone/attachments/${pdf.id}/report (final).pdf (8 B, application/pdf)`,
        `- .agentone/attachments/${page.id}/page.html (9 B, text/html)`,
        '</attachments>',
      ].join('\n'),
    )

    // Sent: no longer a draft, so the composer cannot discard it.
    const discard = await request(`/api/uploads/${pdf.id}`, { method: 'DELETE' }, cookie)
    expect(discard.status).toBe(409)

    // pi's file has the footer, the chat row does not. Read from scratch, the rows still match pi's file, so
    // nothing is rebuilt (a rebuild would give every row a new id).
    const before = await messagesOf(sessionId, cookie)
    setPiSyncState(desk.db, sessionId, { offset: 0, mtime: 0, leafId: null })
    const after = await messagesOf(sessionId, cookie)
    expect(after.map((m) => m.id)).toEqual(before.map((m) => m.id))
    expect(after[0]!.attachments.map((a) => a.path)).toEqual(userMessage.attachments.map((a) => a.path))

    // A second turn in the same chat keeps the first one as it was.
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Thanks', model: MODEL }, cookie)
    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
    const later = await messagesOf(sessionId, cookie)
    expect(later.map((m) => m.content)).toEqual(['Summarize these', 'Read it.', 'Thanks', 'Second answer.'])
    expect(later[0]!.attachments).toHaveLength(2)
  },
  TURN_TIMEOUT_MS,
)

test(
  'files alone are a message, and name the chat',
  async () => {
    faux.setResponses([fauxAssistantMessage('Got it.')])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    const doc = await upload(cookie, '季度报告.docx', 'application/octet-stream', 'docx')
    const sent = await post(
      `/api/sessions/${sessionId}/messages`,
      { content: '', model: MODEL, files: [doc.id] },
      cookie,
    )
    expect(sent.status).toBe(202)
    const { session } = (await sent.json()) as { session: SessionDTO }
    expect(session.title).toBe('季度报告.docx')
    await waitForSession(sessionId, cookie, (item) => item.status === 'settled')
  },
  TURN_TIMEOUT_MS,
)

test('bad files are refused before anything is sent', async () => {
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  const doc = await upload(cookie, 'a.txt', 'text/plain', 'a')
  const send = (body: Record<string, unknown>) =>
    post(`/api/sessions/${sessionId}/messages`, { content: 'x', model: MODEL, ...body }, cookie)

  const unknown = await send({ files: ['att_nope'] })
  expect(unknown.status).toBe(400)
  expect(((await unknown.json()) as any).error).toBe('A file is no longer available. Remove it and attach it again.')
  expect((await send({ files: 'att_x' })).status).toBe(400)
  expect((await send({ files: [1] })).status).toBe(400)
  const many = await Promise.all(Array.from({ length: 9 }, (_, i) => upload(cookie, `${i}.txt`, 'text/plain', 'x')))
  const tooMany = await send({ files: many.map((item) => item.id) })
  expect(tooMany.status).toBe(400)
  expect(((await tooMany.json()) as any).error).toBe('Attach at most 8 files.')
  const command = await send({ content: '/compact', files: [doc.id] })
  expect(command.status).toBe(400)
  expect(((await command.json()) as any).error).toContain('Commands cannot carry files')

  expect(await messagesOf(sessionId, cookie)).toEqual([])
  expect(existsSync(join(workspace, '.agentone'))).toBe(false)
  // Still a draft: the composer can take it out.
  expect((await request(`/api/uploads/${doc.id}`, { method: 'DELETE' }, cookie)).status).toBe(200)
})

test(
  'a queued message with a file reaches pi with its footer, and is claimed when delivered',
  async () => {
    const users: string[] = []
    faux.setResponses([
      fauxAssistantMessage([fauxText('Working.'), fauxToolCall('bash', { command: 'sleep 0.4' })], {
        stopReason: 'toolUse',
      }),
      (context) => {
        users.push(lastUser(context))
        return fauxAssistantMessage('Done.')
      },
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Start.', model: MODEL }, cookie)
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.role === 'tool' && m.toolStatus === 'running'),
      'the tool did not start',
    )
    const doc = await upload(cookie, 'notes.md', 'text/markdown', '# notes')
    const sent = await post(
      `/api/sessions/${sessionId}/messages`,
      { content: 'also read this', model: MODEL, delivery: 'steer', files: [doc.id] },
      cookie,
    )
    expect(((await sent.json()) as any).queued).toBe(true)

    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
    expect(users[0]).toBe(
      `also read this\n\n<attachments>\n- .agentone/attachments/${doc.id}/notes.md (7 B, text/markdown)\n</attachments>`,
    )
    const delivered = (await messagesOf(sessionId, cookie)).find((m) => m.content === 'also read this')
    expect(delivered).toMatchObject({ status: 'complete' })
    expect(delivered!.queued).toBeUndefined()
    expect(delivered!.attachments.map((a) => a.id)).toEqual([doc.id])
  },
  TURN_TIMEOUT_MS,
)

test(
  'taking a queued message back hands its files back as drafts',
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
    const doc = await upload(cookie, 'plan.pdf', 'application/pdf', '%PDF')
    const queued = await post(
      `/api/sessions/${sessionId}/messages`,
      { content: 'with a file', model: MODEL, files: [doc.id] },
      cookie,
    )
    const queuedId = ((await queued.json()) as any).userMessage.id as string

    const withdrawn = await request(`/api/sessions/${sessionId}/queued/${queuedId}`, { method: 'DELETE' }, cookie)
    expect(withdrawn.status).toBe(200)
    expect(await withdrawn.json()).toEqual({ ok: true, text: 'with a file', files: [doc] })
    // A draft again: still downloadable, and the composer may discard it.
    expect((await request(`/api/attachments/${doc.id}`, {}, cookie)).status).toBe(200)
    expect((await request(`/api/uploads/${doc.id}`, { method: 'DELETE' }, cookie)).status).toBe(200)

    // A stop hands back files too.
    const other = await upload(cookie, 'b.txt', 'text/plain', 'b')
    await post(`/api/sessions/${sessionId}/messages`, { content: 'later', model: MODEL, files: [other.id] }, cookie)
    const stopped = await post(`/api/sessions/${sessionId}/abort`, {}, cookie)
    const { returned } = (await stopped.json()) as any
    expect(returned).toEqual([{ text: 'later', images: 0, files: [other] }])
    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  },
  TURN_TIMEOUT_MS,
)

// 1x1 transparent PNG.
const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='

test(
  'an image uploaded ahead goes to the model by id, with the ones sent inside the message, and leaves with the chat',
  async () => {
    let seen: { type: string; data?: string; mimeType?: string }[] = []
    faux.setResponses([
      (context) => {
        seen = context.messages.at(-1)!.content as typeof seen
        return fauxAssistantMessage('Seen.')
      },
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    const shot = await upload(cookie, 'shot.png', 'image/png', Buffer.from(PNG, 'base64'))
    const doc = await upload(cookie, 'a.txt', 'text/plain', 'a')

    const sent = await post(
      `/api/sessions/${sessionId}/messages`,
      {
        content: 'Look',
        model: MODEL,
        images: [{ mimeType: 'image/png', data: PNG, name: 'old.png' }, { upload: shot.id }],
        files: [doc.id],
      },
      cookie,
    )
    expect(sent.status).toBe(202)
    const { userMessage } = (await sent.json()) as { userMessage: MessageDTO }
    expect(userMessage.attachments.map((item) => item.name)).toEqual(['old.png', 'shot.png', 'a.txt'])
    // Drawn as a picture, not a file card: no path. The agent is told where the original is.
    expect(userMessage.attachments[1]).toEqual(shot)
    const original = `.agentone/attachments/${shot.id}/shot.png`
    expect(readFileSync(join(workspace, original)).toString('base64')).toBe(PNG)
    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
    expect(seen.filter((part) => part.type === 'image').map((part) => part.data)).toEqual([PNG, PNG])
    expect(seen.map((part) => (part as { text?: string }).text ?? '').join('')).toContain(
      `- ${original} (68 B, image/png, shown in this message)`,
    )
    // Read back from pi's file, the message is the same one: no rebuild, no second card for the original.
    const before = await messagesOf(sessionId, cookie)
    setPiSyncState(desk.db, sessionId, { offset: 0, mtime: 0, leafId: null })
    const after = await messagesOf(sessionId, cookie)
    expect(after.map((m) => m.id)).toEqual(before.map((m) => m.id))
    expect(after[0]!.content).toBe('Look')

    const served = await request(`/api/attachments/${shot.id}`, {}, cookie)
    expect(served.headers.get('content-type')).toBe('image/png')
    expect(served.headers.get('content-disposition')).toBeNull()
    // Sent: no longer a draft.
    expect((await request(`/api/uploads/${shot.id}`, { method: 'DELETE' }, cookie)).status).toBe(409)

    // The chat goes, its pictures with it. The file stays, as files do.
    expect((await request(`/api/sessions/${sessionId}`, { method: 'DELETE' }, cookie)).status).toBe(200)
    expect((await request(`/api/attachments/${shot.id}`, {}, cookie)).status).toBe(404)
    expect((await request(`/api/attachments/${doc.id}`, {}, cookie)).status).toBe(200)
  },
  TURN_TIMEOUT_MS,
)

test(
  'a big image is kept as it is; the model gets it at its limit, a tile gets a small one, and a queued one is claimed',
  async () => {
    const prompts: string[] = []
    const widths: number[] = []
    const look = (context: { messages: unknown }) => {
      const parts = (context.messages as { role: string; content: any }[])
        .filter((m) => m.role === 'user')
        .at(-1)!.content
      prompts.push(parts.map((part: { text?: string }) => part.text ?? '').join(''))
      for (const part of parts) if (part.type === 'image') widths.push(widthOf(Buffer.from(part.data, 'base64')))
    }
    faux.setResponses([
      (context) => {
        look(context)
        return fauxAssistantMessage([fauxToolCall('bash', { command: 'sleep 1' })], { stopReason: 'toolUse' })
      },
      fauxAssistantMessage('First done.'),
      (context) => {
        look(context)
        return fauxAssistantMessage('Second done.')
      },
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    const bytes = noisyPng(2400, 1200)
    const big = await upload(cookie, 'big.png', 'image/png', bytes)
    const body = { model: MODEL, images: [{ upload: big.id }] }
    expect((await post(`/api/sessions/${sessionId}/messages`, { ...body, content: 'One' }, cookie)).status).toBe(202)
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.role === 'tool' && m.toolStatus === 'running'),
      'the tool did not start',
    )
    const later = { ...body, content: 'Two', delivery: 'followUp' }
    expect((await post(`/api/sessions/${sessionId}/messages`, later, cookie)).status).toBe(202)
    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

    // Scaled here, so pi has nothing left to scale and adds no note of its own after the footer.
    expect(widths).toEqual([2000, 2000])
    for (const prompt of prompts) {
      expect(prompt).toEndWith('image/png, shown in this message at 2000x1000 of 2400x1200)\n</attachments>')
    }
    const kept = readFileSync(join(workspace, `.agentone/attachments/${big.id}/big.png`))
    expect(kept.equals(bytes)).toBe(true)
    const before = await messagesOf(sessionId, cookie)
    expect(before.map((m) => m.content).filter(Boolean)).toEqual(expect.arrayContaining(['One', 'Two']))
    expect(before.some((m) => m.queued)).toBe(false)
    setPiSyncState(desk.db, sessionId, { offset: 0, mtime: 0, leafId: null })
    expect((await messagesOf(sessionId, cookie)).map((m) => m.id)).toEqual(before.map((m) => m.id))

    const full = await request(`/api/attachments/${big.id}`, {}, cookie)
    expect(Buffer.from(await full.arrayBuffer()).equals(bytes)).toBe(true)
    for (let i = 0; i < 2; i++) {
      const tile = await request(`/api/attachments/${big.id}?size=small`, {}, cookie)
      expect(tile.status).toBe(200)
      expect(tile.headers.get('content-disposition')).toBeNull()
      expect((await tile.arrayBuffer()).byteLength).toBeLessThan(bytes.length / 2)
    }
  },
  TURN_TIMEOUT_MS,
)

test('an uploaded image that is unknown, not a picture, or one too many is refused', async () => {
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  const page = await upload(cookie, 'page.html', 'text/html', '<p>hi</p>')
  const shot = await upload(cookie, 'shot.png', 'image/png', Buffer.from(PNG, 'base64'))
  const send = async (images: unknown) => {
    const response = await post(`/api/sessions/${sessionId}/messages`, { content: 'x', model: MODEL, images }, cookie)
    return { status: response.status, error: ((await response.json()) as any).error as string }
  }
  expect(await send([{ upload: 'att_nope' }])).toEqual({
    status: 400,
    error: 'An image is no longer available. Remove it and attach it again.',
  })
  expect((await send([{ upload: 7 }])).status).toBe(400)
  expect((await send([{ upload: page.id }])).error).toBe('Attach PNG, JPEG, WebP, or GIF images.')
  const broken = await upload(cookie, 'broken.png', 'image/png', 'not a picture')
  expect((await send([{ upload: broken.id }])).error).toContain('broken.png could not be read as an image.')
  expect((await send(Array.from({ length: 7 }, () => ({ upload: shot.id })))).error).toBe('Attach at most 6 images.')
  // Refused: still a draft the composer can drop.
  expect((await request(`/api/uploads/${shot.id}`, { method: 'DELETE' }, cookie)).status).toBe(200)
})

test(
  'taking a queued message back hands its uploaded images back too',
  async () => {
    faux.setResponses([
      fauxAssistantMessage([fauxToolCall('bash', { command: 'sleep 1' })], { stopReason: 'toolUse' }),
      fauxAssistantMessage('First done.'),
    ])
    const cookie = await pair()
    const sessionId = await newSession(cookie)
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Start.', model: MODEL }, cookie)
    await waitFor(
      async () => (await messagesOf(sessionId, cookie)).some((m) => m.role === 'tool' && m.toolStatus === 'running'),
      'the tool did not start',
    )
    const shot = await upload(cookie, 'shot.png', 'image/png', Buffer.from(PNG, 'base64'))
    const doc = await upload(cookie, 'a.txt', 'text/plain', 'a')
    const body = { content: 'later', model: MODEL, images: [{ upload: shot.id }], files: [doc.id] }
    const queued = await post(`/api/sessions/${sessionId}/messages`, body, cookie)
    const queuedId = ((await queued.json()) as any).userMessage.id as string
    const withdrawn = await request(`/api/sessions/${sessionId}/queued/${queuedId}`, { method: 'DELETE' }, cookie)
    expect(await withdrawn.json()).toEqual({ ok: true, text: 'later', pictures: [shot], files: [doc] })

    // The same ones, sent again, and a stop: only the image sent inside the message is lost.
    const inline = { mimeType: 'image/png', data: PNG, name: 'old.png' }
    const again = { ...body, images: [{ upload: shot.id }, inline] }
    expect((await post(`/api/sessions/${sessionId}/messages`, again, cookie)).status).toBe(202)
    const stopped = await post(`/api/sessions/${sessionId}/abort`, {}, cookie)
    expect(((await stopped.json()) as any).returned).toEqual([
      { text: 'later', images: 1, pictures: [shot], files: [doc] },
    ])
    expect((await request(`/api/attachments/${shot.id}`, {}, cookie)).status).toBe(200)
    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  },
  TURN_TIMEOUT_MS,
)

/** A PNG with noise in it, so it does not compress to nothing. */
function noisyPng(width: number, height: number) {
  const raw = Buffer.alloc((width * 3 + 1) * height)
  let seed = 1
  for (let i = 0; i < raw.length; i++) {
    seed = (seed * 1103515245 + 12345) & 0x7fffffff
    raw[i] = i % (width * 3 + 1) === 0 ? 0 : (i % 200) + (seed >> 26)
  }
  const chunk = (type: string, data: Buffer) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const head = Buffer.alloc(4)
    head.writeUInt32BE(data.length)
    const tail = Buffer.alloc(4)
    tail.writeUInt32BE(crc32(body))
    return Buffer.concat([head, body, tail])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(width, 0)
  header.writeUInt32BE(height, 4)
  header.set([8, 2], 8)
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const data = chunk('IDAT', deflateSync(raw, { level: 1 }))
  return Buffer.concat([signature, chunk('IHDR', header), data, chunk('IEND', Buffer.alloc(0))])
}

/** The width of a PNG or a JPEG. */
function widthOf(bytes: Buffer) {
  if (bytes[0] === 0x89) return bytes.readUInt32BE(16)
  let at = 2
  while (bytes[at + 1]! < 0xc0 || bytes[at + 1]! > 0xc2) at += 2 + bytes.readUInt16BE(at + 2)
  return bytes.readUInt16BE(at + 7)
}

/** The text of the last user message the model was given. */
function lastUser(context: { messages: unknown }) {
  const users = (context.messages as { role: string; content: { type: string; text?: string }[] }[]).filter(
    (message) => message.role === 'user',
  )
  return (users.at(-1)?.content ?? []).map((part) => part.text ?? '').join('')
}

async function upload(cookie: string, name: string, type: string, body: string | Buffer<ArrayBuffer>) {
  const response = await request(
    '/api/uploads',
    { method: 'POST', headers: { 'content-type': type, 'x-file-name': encodeURIComponent(name) }, body },
    cookie,
  )
  expect(response.status).toBe(201)
  return ((await response.json()) as any).upload as { id: string; name: string; size: number; mimeType: string }
}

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

function request(path: string, init: RequestInit, cookie: string) {
  const headers = new Headers(init.headers)
  headers.set('cookie', cookie)
  return desk.app.request(path, { ...init, headers }, from(LOCAL))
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
