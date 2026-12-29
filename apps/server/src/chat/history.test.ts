import { afterEach, beforeEach, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from '@earendil-works/pi-ai'
import { ModelRuntime, SessionManager } from '@earendil-works/pi-coding-agent'
import { createApp } from '../app.ts'
import { openDatabase } from '../db/database.ts'
import { listProjects } from '../projects/project-store.ts'
import {
  HistoryCursorError,
  SUMMARY_TEXT_LIMIT,
  SUMMARY_TOOL_LIMIT,
  listMessagePage,
  parseHistoryQuery,
  presentMessage,
} from './history.ts'
import { ensurePiProjectSessionDir, MAX_TOOL_OUTPUT, takePiSyncCalls } from './pi-session-sync.ts'
import { createSession, getMessage, getSession, insertMessage, listMessages } from './session-store.ts'
import type { MessageDTO, SessionDTO } from '../types.ts'

let dir: string
let db: ReturnType<typeof openDatabase>
let sessionId: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'desk-history-'))
  db = openDatabase(dir, dir)
  sessionId = createSession(db, listProjects(db)[0].id, 'Paged').id
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function seed(count: number) {
  const ids: string[] = []
  for (let index = 0; index < count; index++) {
    ids.push(
      insertMessage(db, {
        sessionId,
        role: index % 3 === 2 ? 'tool' : index % 3 === 0 ? 'user' : 'assistant',
        content: `message-${index}`,
        toolName: index % 3 === 2 ? 'read' : null,
        toolStatus: index % 3 === 2 ? 'done' : null,
        status: 'complete',
      }).id,
    )
  }
  return ids
}

test('the newest page comes first and nextCursor walks older without overlap', () => {
  const ids = seed(5)
  const first = listMessagePage(db, sessionId, { limit: 2, cursor: null, direction: 'before', view: 'full' })
  expect(first.messages.map((message) => message.content)).toEqual(['message-3', 'message-4'])
  expect(first.page.nextCursor).toBe(ids[3])
  expect(first.page.prevCursor).toBeNull()
  expect(first.messages.every((message) => message.body === 'full')).toBe(true)

  const second = listMessagePage(db, sessionId, {
    limit: 2,
    cursor: first.page.nextCursor,
    direction: 'before',
    view: 'full',
  })
  expect(second.messages.map((message) => message.content)).toEqual(['message-1', 'message-2'])
  expect(second.page.prevCursor).toBe(ids[2])

  const third = listMessagePage(db, sessionId, {
    limit: 2,
    cursor: second.page.nextCursor,
    direction: 'before',
    view: 'full',
  })
  expect(third.messages.map((message) => message.content)).toEqual(['message-0'])
  expect(third.page.nextCursor).toBeNull()

  const forward = listMessagePage(db, sessionId, {
    limit: 2,
    cursor: ids[0]!,
    direction: 'after',
    view: 'summary',
  })
  expect(forward.messages.map((message) => message.content)).toEqual(['message-1', 'message-2'])
})

test('summary and notLoaded leave out long tool output; a live row stays complete', () => {
  const tool = insertMessage(db, {
    sessionId,
    role: 'tool',
    content: 'Z'.repeat(SUMMARY_TOOL_LIMIT + 50),
    toolName: 'bash',
    toolInput: { command: 'echo ' + 'x'.repeat(500) },
    toolStatus: 'done',
    status: 'complete',
  })
  const summary = presentMessage(tool, 'summary')
  expect(summary.body).toBe('summary')
  expect(summary.truncated).toBe(true)
  expect(summary.content.length).toBe(SUMMARY_TOOL_LIMIT)
  expect(summary.content).not.toContain('Z'.repeat(SUMMARY_TOOL_LIMIT + 1))
  expect(JSON.stringify(summary.toolInput).length).toBeLessThan(JSON.stringify(tool.toolInput).length)

  const omitted = presentMessage(tool, 'notLoaded')
  expect(omitted.body).toBe('notLoaded')
  expect(omitted.content).toBe('')
  expect(omitted.toolInput).toBeNull()
  expect(omitted.toolName).toBe('bash')

  const live = insertMessage(db, {
    sessionId,
    role: 'assistant',
    content: 'Y'.repeat(SUMMARY_TOOL_LIMIT + 80),
    status: 'streaming',
  })
  const streaming = presentMessage(live, 'summary')
  expect(streaming.content).toBe(live.content)
  expect(streaming.body).toBeUndefined()

  expect(() =>
    listMessagePage(db, sessionId, { limit: 1, cursor: 'msg_missing', direction: 'before', view: 'summary' }),
  ).toThrow(HistoryCursorError)
})

test('summary pages do not select a whole tool input, and the open page leaves tool rows unloaded', () => {
  const blob = `TOOLBLOB_${'x'.repeat(8_000)}`
  insertMessage(db, {
    sessionId,
    role: 'tool',
    content: 'short',
    toolName: 'write',
    toolInput: { path: 'src/a.ts', content: blob },
    toolStatus: 'done',
    status: 'complete',
  })
  const summary = listMessagePage(db, sessionId, { limit: 5, cursor: null, direction: 'before', view: 'summary' })
  const packed = JSON.stringify(summary)
  expect(packed).not.toContain('TOOLBLOB_')
  expect(packed).toContain('src/a.ts')
  const tool = summary.messages.find((message) => message.role === 'tool')
  expect(tool?.truncated).toBe(true)
  expect(tool?.toolInput?.path).toBe('src/a.ts')

  const open = listMessagePage(db, sessionId, {
    limit: 5,
    cursor: null,
    direction: 'before',
    view: 'summary',
    toolView: 'notLoaded',
  })
  const hidden = open.messages.find((message) => message.role === 'tool')
  expect(hidden?.body).toBe('notLoaded')
  expect(hidden?.content).toBe('')
  expect(hidden?.toolInput).toBeNull()
  expect(hidden?.toolName).toBe('write')
  expect(hidden?.toolStatus).toBe('done')
  expect(JSON.stringify(open)).not.toContain('TOOLBLOB_')
  expect(JSON.stringify(open)).not.toContain('src/a.ts')
})

test('parseHistoryQuery keeps the unpaged transcript unless a page was asked for', () => {
  expect(parseHistoryQuery({}, 'legacy')).toEqual({ legacy: true })
  expect(parseHistoryQuery({}, 'page')).toMatchObject({ query: { limit: 40, view: 'summary', direction: 'before' } })
  expect(parseHistoryQuery({ limit: '0' }, 'legacy')).toEqual({ error: 'limit must be between 1 and 200.' })
  expect(parseHistoryQuery({ view: 'nope' }, 'page')).toEqual({
    error: 'view must be notLoaded, summary, or full.',
  })
  expect(parseHistoryQuery({ direction: 'sideways' }, 'legacy')).toEqual({
    error: 'direction must be before or after.',
  })
})

test('the session list does not project transcript bodies', async () => {
  const workspace = join(dir, 'workspace')
  const agentDir = join(dir, 'pi-agent')
  mkdirSync(workspace)
  const runtime = await ModelRuntime.create({
    authPath: join(dir, 'auth.json'),
    modelsPath: null,
    refreshOnCreate: false,
  })
  const desk = createApp({
    dataDir: join(dir, 'data'),
    defaultWorkspace: workspace,
    modelRuntime: runtime,
    agentDir,
  })
  try {
    const cookie = await pair(desk)
    const sharedDir = ensurePiProjectSessionDir(workspace, agentDir)
    const cli = SessionManager.create(workspace, sharedDir)
    const huge = 'A'.repeat(MAX_TOOL_OUTPUT + 2_000)
    cli.appendMessage({ role: 'user', content: 'Inspect big output', timestamp: 1_700_000_001_000 })
    cli.appendMessage(
      fauxAssistantMessage([fauxText('Reading.'), fauxToolCall('read', { path: 'huge.lock' }, { id: 'call_big' })], {
        stopReason: 'toolUse',
        timestamp: 1_700_000_002_000,
      }),
    )
    cli.appendMessage({
      role: 'toolResult',
      toolCallId: 'call_big',
      toolName: 'read',
      content: [{ type: 'text', text: huge }],
      isError: false,
      timestamp: 1_700_000_003_000,
    })
    cli.appendMessage(fauxAssistantMessage('All checked.', { timestamp: 1_700_000_004_000 }))

    const listed = await getJson<{ sessions: SessionDTO[] }>(desk, '/api/sessions', cookie)
    expect(JSON.stringify(listed)).not.toContain('A'.repeat(200))
    expect(listed.sessions).toHaveLength(1)
    expect(listed.sessions[0]?.title).toBe('Inspect big output')
    expect(listed.sessions[0]?.preview === 'All checked.' || listed.sessions[0]?.preview === 'Reading.').toBe(true)
    expect(listed.sessions[0]).not.toHaveProperty('messages')
    const count = desk.db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM messages').get()
    expect(count?.n).toBe(0)

    const discovered = listed.sessions[0]!.id
    const summary = await getJson<{ messages: MessageDTO[]; page: { view: string; nextCursor: string | null } }>(
      desk,
      `/api/sessions/${discovered}/messages?limit=2&view=summary`,
      cookie,
    )
    expect(summary.page.view).toBe('summary')
    expect(summary.messages.length).toBeLessThanOrEqual(2)
    const toolSummary = summary.messages.find((message) => message.role === 'tool')
    expect(toolSummary?.truncated).toBe(true)
    expect(toolSummary?.content.length).toBe(SUMMARY_TOOL_LIMIT)
    expect(toolSummary?.content).not.toContain('A'.repeat(SUMMARY_TOOL_LIMIT + 1))
    expect(summary.messages.at(-1)?.content).toBe('All checked.')

    const projects = await getJson<{ projects: { id: string }[] }>(desk, '/api/projects', cookie)
    const created = await desk.app.request(
      '/api/sessions',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ projectId: projects.projects[0]!.id, title: 'Pages' }),
      },
      from(LOCAL),
    )
    expect(created.status).toBe(201)
    const pagedId = ((await created.json()) as { session: SessionDTO }).session.id
    const ids: string[] = []
    for (let index = 0; index < 3; index++) {
      ids.push(
        insertMessage(desk.db, { sessionId: pagedId, role: 'user', content: `page-${index}`, status: 'complete' }).id,
      )
    }
    const tool = insertMessage(desk.db, {
      sessionId: pagedId,
      role: 'tool',
      content: 'Q'.repeat(1_000),
      toolName: 'read',
      toolInput: { path: 'notes.txt' },
      toolStatus: 'done',
      status: 'complete',
    })

    const page = await getJson<{ messages: MessageDTO[]; page: { view: string; nextCursor: string | null } }>(
      desk,
      `/api/sessions/${pagedId}/messages?limit=2&view=summary`,
      cookie,
    )
    expect(page.messages.map((message) => message.content.slice(0, 6))).toEqual(['page-2', 'Q'.repeat(6)])
    expect(page.page.nextCursor).toBe(ids[2])
    expect(page.messages[1]?.truncated).toBe(true)
    expect(page.messages[1]?.content.length).toBe(SUMMARY_TOOL_LIMIT)

    const older = await getJson<{ messages: MessageDTO[] }>(
      desk,
      `/api/sessions/${pagedId}/messages?limit=2&direction=before&view=notLoaded&cursor=${page.page.nextCursor}`,
      cookie,
    )
    expect(older.messages.map((message) => message.body)).toEqual(['notLoaded', 'notLoaded'])
    expect(older.messages.every((message) => message.content === '')).toBe(true)

    const full = await getJson<{ message: MessageDTO }>(desk, `/api/sessions/${pagedId}/messages/${tool.id}`, cookie)
    expect(full.message.content).toBe('Q'.repeat(1_000))
    expect(full.message.body).toBe('full')

    const legacy = await getJson<{ messages: MessageDTO[]; page?: unknown }>(
      desk,
      `/api/sessions/${pagedId}/messages`,
      cookie,
    )
    expect(legacy.page).toBeUndefined()
    expect(legacy.messages.map((message) => message.content)).toContain('Q'.repeat(1_000))
    expect(legacy.messages.every((message) => message.body === undefined)).toBe(true)

    const missing = await desk.app.request(`/api/sessions/${pagedId}/messages?cursor=msg_missing&limit=1`, {
      headers: { cookie },
    })
    expect(missing.status).toBe(400)

    const stream = await desk.app.request(`/api/sessions/${pagedId}/stream?limit=2&view=summary`, {
      headers: { cookie },
    })
    const reader = stream.body?.getReader()
    if (!reader) throw new Error('missing stream body')
    const { value } = await reader.read()
    const text = new TextDecoder().decode(value)
    expect(text).toContain('event: snapshot')
    const dataLine = text.split('\n').find((line) => line.startsWith('data: '))
    const snapshot = JSON.parse(dataLine?.slice('data: '.length) ?? '{}') as {
      messages: MessageDTO[]
      page: { view: string; limit: number }
    }
    expect(snapshot.page).toMatchObject({ view: 'summary', limit: 2 })
    expect(snapshot.messages).toHaveLength(2)
    expect(JSON.stringify(snapshot.messages)).not.toContain('Q'.repeat(SUMMARY_TOOL_LIMIT + 1))
    await reader.cancel()
    expect(listMessages(desk.db, pagedId).length).toBeGreaterThan(snapshot.messages.length)
    expect(getMessage(desk.db, tool.id)?.content.length).toBe(1_000)

    // Invalid cursor on SSE stream returns 400 cleanly before opening the stream.
    const badStream = await desk.app.request(`/api/sessions/${pagedId}/stream?cursor=msg_missing&limit=2`, {
      headers: { cookie },
    })
    expect(badStream.status).toBe(400)

    takePiSyncCalls()
    const opened = await getJson<{ messages: MessageDTO[] }>(
      desk,
      `/api/sessions/${pagedId}/messages?limit=2&view=summary&toolView=notLoaded`,
      cookie,
    )
    const hiddenTool = opened.messages.find((message) => message.role === 'tool')
    expect(hiddenTool?.body).toBe('notLoaded')
    expect(hiddenTool?.toolInput).toBeNull()
    expect(hiddenTool?.content).toBe('')
    expect(JSON.stringify(opened)).not.toContain('Q'.repeat(SUMMARY_TOOL_LIMIT + 1))

    const live = await desk.app.request(`/api/sessions/${pagedId}/stream?live=1`, { headers: { cookie } })
    const liveReader = live.body?.getReader()
    if (!liveReader) throw new Error('missing live stream')
    const liveChunk = new TextDecoder().decode((await liveReader.read()).value)
    expect(liveChunk).toContain('event: ready')
    expect(liveChunk).not.toContain('event: snapshot')
    expect(liveChunk).not.toContain('Q'.repeat(40))
    const readyLine = liveChunk.split('\n').find((line) => line.startsWith('data: '))
    const ready = JSON.parse(readyLine?.slice('data: '.length) ?? '{}') as { head: string; messages?: unknown }
    expect(ready.head).toBe(tool.id)
    expect(ready.messages).toBeUndefined()
    await liveReader.cancel()
    expect(takePiSyncCalls()).toBe(1)

    // Paginated & filtered session list (`GET /api/sessions?limit&cursor&q&fast=1`).
    const sessPage1 = await getJson<{ sessions: SessionDTO[]; page: { limit: number; nextCursor: string | null } }>(
      desk,
      '/api/sessions?limit=1&fast=1',
      cookie,
    )
    expect(sessPage1.sessions).toHaveLength(1)
    expect(sessPage1.page.nextCursor).toBe(sessPage1.sessions[0]!.id)
    const sessPage2 = await getJson<{ sessions: SessionDTO[]; page: { limit: number; nextCursor: string | null } }>(
      desk,
      `/api/sessions?limit=1&fast=1&cursor=${sessPage1.page.nextCursor}`,
      cookie,
    )
    expect(sessPage2.sessions).toHaveLength(1)
    expect(sessPage2.sessions[0]!.id).not.toBe(sessPage1.sessions[0]!.id)
    const filtered = await getJson<{ sessions: SessionDTO[] }>(desk, '/api/sessions?q=Inspect&fast=1', cookie)
    expect(filtered.sessions.map((s) => s.id)).toEqual([discovered])
    const badSessCursor = await desk.app.request('/api/sessions?limit=1&cursor=sess_nope', { headers: { cookie } })
    expect(badSessCursor.status).toBe(400)
  } finally {
    await desk.close()
  }
})

test('row-value pagination handles tied (display_order, item_order), emojis, and wide tool inputs', () => {
  const tiedIds: string[] = []
  for (let i = 0; i < 4; i++) {
    tiedIds.push(
      insertMessage(db, {
        sessionId,
        role: 'assistant',
        content: `tied-${i}`,
        status: 'complete',
        order: { group: 10, position: 0 },
      }).id,
    )
  }
  const p1 = listMessagePage(db, sessionId, { limit: 2, cursor: null, direction: 'before', view: 'full' })
  expect(p1.messages.map((m) => m.id)).toEqual([tiedIds[2], tiedIds[3]])
  const p2 = listMessagePage(db, sessionId, { limit: 2, cursor: p1.page.nextCursor, direction: 'before', view: 'full' })
  expect(p2.messages.map((m) => m.id)).toEqual([tiedIds[0], tiedIds[1]])
  expect(p2.page.nextCursor).toBeNull()
  const fwd = listMessagePage(db, sessionId, { limit: 2, cursor: tiedIds[0], direction: 'after', view: 'full' })
  expect(fwd.messages.map((m) => m.id)).toEqual([tiedIds[1], tiedIds[2]])

  // Surrogate pair right across the summary boundary is never split into a lone high surrogate.
  const emojiBoundary = 'a'.repeat(SUMMARY_TEXT_LIMIT - 1) + '🚀' + 'tail'
  const emojiRow = insertMessage(db, { sessionId, role: 'assistant', content: emojiBoundary, status: 'complete' })
  const emojiSummary = presentMessage(emojiRow, 'summary')
  expect(emojiSummary.truncated).toBe(true)
  expect(emojiSummary.content.charCodeAt(emojiSummary.content.length - 1)).not.toBe(0xd83d)

  // Wide tool inputs with dozens of keys are bounded in summary mode.
  const wideInput: Record<string, string> = {}
  for (let i = 0; i < 40; i++) wideInput[`k${i}`] = 'v'.repeat(30)
  const wideRow = insertMessage(db, {
    sessionId,
    role: 'tool',
    content: 'ok',
    toolName: 'mcp_wide',
    toolInput: wideInput,
    toolStatus: 'done',
    status: 'complete',
  })
  const wideSummary = presentMessage(wideRow, 'summary')
  expect(wideSummary.truncated).toBe(true)
  expect(Object.keys(wideSummary.toolInput ?? {}).length).toBeLessThanOrEqual(16)
})

test('renaming an unopened CLI session never drops its transcript, and discovery preserves mtime order', async () => {
  const workspace = join(dir, 'ws-rename')
  const agentDir = join(dir, 'pi-rename')
  mkdirSync(workspace)
  const runtime = await ModelRuntime.create({
    authPath: join(dir, 'auth-rename.json'),
    modelsPath: null,
    refreshOnCreate: false,
  })
  const desk = createApp({
    dataDir: join(dir, 'data-rename'),
    defaultWorkspace: workspace,
    modelRuntime: runtime,
    agentDir,
  })
  try {
    const cookie = await pair(desk)
    const sharedDir = ensurePiProjectSessionDir(workspace, agentDir)
    const cli = SessionManager.create(workspace, sharedDir)
    cli.appendMessage({ role: 'user', content: 'Original question', timestamp: 1_700_000_001_000 })
    cli.appendMessage(
      fauxAssistantMessage('Important answer that must survive rename.', { timestamp: 1_700_000_002_000 }),
    )
    cli.appendSessionInfo('Old CLI Name')
    const file = cli.getSessionFile()!
    const past = new Date(1_700_000_010_000)
    utimesSync(file, past, past)

    const listed1 = await getJson<{ sessions: SessionDTO[] }>(desk, '/api/sessions', cookie)
    expect(listed1.sessions).toHaveLength(1)
    const id = listed1.sessions[0]!.id
    expect(listed1.sessions[0]!.title).toBe('Old CLI Name')
    // Discovery must keep the file's mtime instead of stamping `Date.now()`.
    expect(listed1.sessions[0]!.updatedAt).toBe(past.getTime())
    // Still unprojected until opened.
    expect(desk.db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM messages').get()?.n).toBe(0)

    // Rename from sidebar BEFORE ever opening the chat.
    const renamed = await desk.app.request(
      `/api/sessions/${id}`,
      {
        method: 'PATCH',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ title: 'Renamed Before Open' }),
      },
      from(LOCAL),
    )
    expect(renamed.status).toBe(200)

    // Opening the chat now MUST still project the entire CLI transcript.
    const opened = await getJson<{ session: SessionDTO; messages: MessageDTO[] }>(
      desk,
      `/api/sessions/${id}/messages?limit=10&view=full`,
      cookie,
    )
    expect(opened.session.title).toBe('Renamed Before Open')
    expect(opened.messages.map((m) => m.content)).toEqual([
      'Original question',
      'Important answer that must survive rename.',
    ])

    // Multi-byte UTF-8 incremental append + partial trailing line preserves exact byte cursor.
    const leaf = SessionManager.open(file).getLeafId()
    const utf8Line = JSON.stringify({
      type: 'message',
      id: 'u_utf8',
      parentId: leaf,
      timestamp: new Date(1_700_000_020_000).toISOString(),
      message: { role: 'user', content: '中文测试 🚀 emoji', timestamp: 1_700_000_020_000 },
    })
    appendFileSync(file, `${utf8Line}\n{"type":"message","id":"partial_utf8","content":"半截`)
    const afterUtf8 = await getJson<{ messages: MessageDTO[] }>(
      desk,
      `/api/sessions/${id}/messages?limit=10&view=full`,
      cookie,
    )
    expect(afterUtf8.messages.at(-1)?.content).toBe('中文测试 🚀 emoji')
    expect(getSession(desk.db, id)?.preview).toBe('中文测试 🚀 emoji')
  } finally {
    await desk.close()
  }
})

test('idle in-memory Pi sessions unload after last subscriber leaves and transparently reload on next turn', async () => {
  const workspace = join(dir, 'ws-idle')
  const agentDir = join(dir, 'pi-idle')
  mkdirSync(workspace)
  const runtime = await ModelRuntime.create({
    authPath: join(dir, 'auth-idle.json'),
    modelsPath: null,
    refreshOnCreate: false,
  })
  const faux = fauxProvider({ tokensPerSecond: 100_000 })
  runtime.registerNativeProvider(faux.provider)
  const seenContextLengths: number[] = []
  faux.setResponses([
    fauxAssistantMessage('First reply.'),
    (ctx) => {
      seenContextLengths.push(ctx.messages.length)
      return fauxAssistantMessage('Remembered after unload.')
    },
  ])
  const desk = createApp({
    dataDir: join(dir, 'data-idle'),
    defaultWorkspace: workspace,
    modelRuntime: runtime,
    agentDir,
    extraModels: faux.models,
    idleUnloadMs: 60,
  })
  try {
    const cookie = await pair(desk)
    const { projects } = await getJson<{ projects: { id: string }[] }>(desk, '/api/projects', cookie)
    const created = await desk.app.request(
      '/api/sessions',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ projectId: projects[0]!.id }),
      },
      from(LOCAL),
    )
    const id = ((await created.json()) as { session: SessionDTO }).session.id

    // Subscribe to the stream before sending so the session stays pinned while watched.
    const abort = new AbortController()
    const streamRes = await desk.app.request(`/api/sessions/${id}/stream?limit=10`, {
      headers: { cookie },
      signal: abort.signal,
    })
    const reader = streamRes.body!.getReader()
    await reader.read()

    await desk.app.request(
      `/api/sessions/${id}/messages`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ content: 'Remember this fact', model: 'faux/faux-1' }),
      },
      from(LOCAL),
    )
    for (let i = 0; i < 100; i++) {
      if (getSession(desk.db, id)?.status === 'settled') break
      await Bun.sleep(10)
    }
    expect(desk.agent.loadedSessionIds()).toContain(id)

    // Still loaded while subscriber is attached past idleUnloadMs.
    await Bun.sleep(110)
    expect(desk.agent.loadedSessionIds()).toContain(id)

    // Disconnect subscriber -> session unloads after grace period.
    abort.abort()
    await reader.cancel()
    for (let i = 0; i < 50; i++) {
      if (!desk.agent.loadedSessionIds().includes(id)) break
      await Bun.sleep(15)
    }
    expect(desk.agent.loadedSessionIds()).not.toContain(id)

    // Sending another turn reloads from disk with full conversation context intact.
    await desk.app.request(
      `/api/sessions/${id}/messages`,
      {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie },
        body: JSON.stringify({ content: 'Do you remember?', model: 'faux/faux-1' }),
      },
      from(LOCAL),
    )
    for (let i = 0; i < 100; i++) {
      if (getSession(desk.db, id)?.status === 'settled') break
      await Bun.sleep(10)
    }
    expect(seenContextLengths[0]).toBeGreaterThanOrEqual(3)
    expect(listMessages(desk.db, id).at(-1)?.content).toBe('Remembered after unload.')
  } finally {
    await desk.close()
  }
})

const LOCAL = '127.0.0.1'

function from(address: string) {
  return { requestIP: () => ({ address, family: 'IPv4' as const, port: 0 }) }
}

/** Signs in as the owner of this fresh desk and returns the session cookie. */
async function pair(desk: ReturnType<typeof createApp>) {
  let response = await desk.app.request(
    '/auth/register',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'owner@example.com', password: 'correct-horse-battery', label: 'Laptop' }),
    },
    from(LOCAL),
  )
  if (response.status === 403) {
    response = await desk.app.request(
      '/auth/login',
      {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'owner@example.com', password: 'correct-horse-battery', label: 'Laptop' }),
      },
      from(LOCAL),
    )
  }
  expect(response.ok).toBe(true)
  const raw = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? ''
  return raw.split(';')[0] ?? ''
}

async function getJson<T>(desk: ReturnType<typeof createApp>, path: string, cookie: string): Promise<T> {
  const response = await desk.app.request(path, { headers: { cookie } }, from(LOCAL))
  expect(response.status).toBe(200)
  return response.json() as Promise<T>
}

test('a reply with a ```ui block is whole in a summary; the same text from the user or a tool is not', () => {
  const content = `${'intro '.repeat(100)}\n\n\`\`\`ui\n<Stat label="Tests" value="12" />\n\`\`\`\n${'after '.repeat(100)}`
  for (const role of ['assistant', 'user', 'tool'] as const) {
    insertMessage(db, { sessionId, role, content, toolName: role === 'tool' ? 'read' : null, status: 'complete' })
  }
  const page = listMessagePage(db, sessionId, { limit: 5, cursor: null, direction: 'before', view: 'summary' })
  const [reply, user, tool] = page.messages
  expect(reply?.content).toBe(content)
  expect(reply?.truncated).toBeUndefined()
  expect(user?.content).toHaveLength(SUMMARY_TEXT_LIMIT)
  expect(user?.truncated).toBe(true)
  expect(tool?.content).toHaveLength(SUMMARY_TOOL_LIMIT)

  // The open page leaves tool rows out, and a page that asks for no bodies still gets none.
  const bare = listMessagePage(db, sessionId, { limit: 5, cursor: null, direction: 'before', view: 'notLoaded' })
  expect(bare.messages.map((message) => message.content)).toEqual(['', '', ''])
})

test('a summary of a large tool input has the keys its line is titled with, and no empty ones', () => {
  const add = (toolName: string, toolInput: Record<string, unknown>) =>
    insertMessage(db, {
      sessionId,
      role: 'tool',
      content: 'ok',
      toolName,
      toolInput,
      toolStatus: 'done',
      status: 'complete',
    })
  add('bash', { command: `git status\n${'x'.repeat(900)}` })
  add('edit', { path: 'src/a.ts', edits: [{ oldText: 'x'.repeat(900), newText: 'y' }] })
  add('lookup', { body: 'x'.repeat(900) })
  const page = listMessagePage(db, sessionId, { limit: 5, cursor: null, direction: 'before', view: 'summary' })
  const [bash, edit, lookup] = page.messages
  expect(Object.keys(bash!.toolInput!)).toEqual(['command'])
  expect(String(bash!.toolInput!.command)).toStartWith('git status\n')
  expect(edit!.toolInput).toEqual({ path: 'src/a.ts' })
  expect(lookup!.toolInput).toEqual({})
  expect(page.messages.map((message) => message.truncated)).toEqual([true, true, true])
})
