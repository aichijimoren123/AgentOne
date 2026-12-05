import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai'
import { ModelRuntime, SessionManager } from '@earendil-works/pi-coding-agent'
import { createApp } from '../app.ts'
import { openDatabase } from '../db/database.ts'
import { listProjects } from '../projects/project-store.ts'
import {
  HistoryCursorError,
  SUMMARY_TOOL_LIMIT,
  listMessagePage,
  parseHistoryQuery,
  presentMessage,
} from './history.ts'
import { ensurePiProjectSessionDir, MAX_TOOL_OUTPUT } from './pi-session-sync.ts'
import { createSession, getMessage, insertMessage, listMessages } from './session-store.ts'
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
