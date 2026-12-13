import { afterEach, beforeEach, expect, test } from 'bun:test'
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type FauxProviderHandle,
} from '@earendil-works/pi-ai'
import { ModelRuntime, SessionManager } from '@earendil-works/pi-coding-agent'
import { createApp } from '../app.ts'
import { getPiSessionFile, getPiSyncState } from './session-store.ts'
import { ensurePiProjectSessionDir, MAX_TOOL_OUTPUT } from './pi-session-sync.ts'
import type { ContextUsageDTO, MessageDTO, ProjectDTO, SessionDTO } from '../types.ts'

type Desk = ReturnType<typeof createApp>

const MODEL = 'faux/faux-1'
const LOCAL = '127.0.0.1'

let desk: Desk
let dir: string
let workspace: string
let agentDir: string
let faux: FauxProviderHandle
let runtime: ModelRuntime

beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-pi-sync-'))
  workspace = join(dir, 'workspace')
  agentDir = join(dir, 'pi-agent')
  mkdirSync(workspace)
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
    agentDir,
    extraModels: faux.models,
  })
}

test('desk chats write directly to the shared .pi/agent/sessions/<encoded-cwd> directory', async () => {
  faux.setResponses([fauxAssistantMessage('Stored in shared pi dir.')])
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Check path', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')

  const expectedDir = ensurePiProjectSessionDir(workspace, agentDir)
  const file = getPiSessionFile(desk.db, sessionId)
  expect(file).toBeTruthy()
  expect(file!.startsWith(expectedDir)).toBe(true)

  // `SessionManager.continueRecent` from the pi CLI finds this exact session in the shared dir.
  const cliResumed = SessionManager.continueRecent(workspace, expectedDir)
  expect(cliResumed.getSessionFile()).toBe(file!)
  const branch = cliResumed.getBranch()
  expect(branch.some((e) => e.type === 'message' && e.message.role === 'assistant')).toBe(true)
})

test('external CLI sessions in .pi/agent/sessions are auto-discovered and projected into slim UI rows', async () => {
  const sharedDir = ensurePiProjectSessionDir(workspace, agentDir)
  const cli = SessionManager.create(workspace, sharedDir)
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

  cli.appendMessage({
    role: 'user',
    content: [
      { type: 'text', text: 'Inspect big output and image' },
      { type: 'image', mimeType: 'image/png', data: png },
    ],
    timestamp: 1_700_000_001_000,
  })
  const assistantMsg = fauxAssistantMessage(
    [fauxText('Let me read that.'), fauxToolCall('read', { path: 'huge.lock' }, { id: 'call_big' })],
    { stopReason: 'toolUse', timestamp: 1_700_000_002_000 },
  )
  cli.appendMessage(assistantMsg)
  const hugeText = 'A'.repeat(MAX_TOOL_OUTPUT + 5_000)
  cli.appendMessage({
    role: 'toolResult',
    toolCallId: 'call_big',
    toolName: 'read',
    content: [{ type: 'text', text: hugeText }],
    isError: false,
    timestamp: 1_700_000_003_000,
  })
  cli.appendMessage(fauxAssistantMessage('All checked.', { timestamp: 1_700_000_004_000 }))

  const cookie = await pair()
  const { sessions } = (await getJson('/api/sessions', cookie)) as { sessions: SessionDTO[] }
  expect(sessions).toHaveLength(1)
  expect(sessions[0]!.title).toBe('Inspect big output and image')

  const { messages } = (await getJson(`/api/sessions/${sessions[0]!.id}/messages`, cookie)) as {
    messages: MessageDTO[]
  }
  expect(messages.map((m) => m.role)).toEqual(['user', 'assistant', 'tool', 'assistant'])

  // User image is extracted to attachment store, not kept inline as raw base64.
  expect(messages[0]!.content).toBe('Inspect big output and image')
  expect(messages[0]!.attachments).toHaveLength(1)
  const attRes = await desk.app.request(
    `/api/attachments/${messages[0]!.attachments[0]!.id}`,
    { headers: { cookie } },
    from(LOCAL),
  )
  expect(attRes.status).toBe(200)
  expect(Buffer.from(await attRes.arrayBuffer()).toString('base64')).toBe(png)

  // Tool call and result are paired, and huge output is clipped to MAX_TOOL_OUTPUT.
  expect(messages[2]!.toolName).toBe('read')
  expect(messages[2]!.toolInput).toEqual({ path: 'huge.lock' })
  expect(messages[2]!.toolStatus).toBe('done')
  expect(messages[2]!.content.length).toBeLessThan(hugeText.length)
  expect(messages[2]!.content).toContain('5000 more characters not shown')
  expect(messages[3]!.content).toBe('All checked.')
})

test('incremental byte-offset sync appends new CLI lines without duplicating rows and reloads live leafId before replying', async () => {
  const seenContextLengths: number[] = []
  faux.setResponses([
    fauxAssistantMessage('First reply from Desk.'),
    (ctx) => {
      seenContextLengths.push(ctx.messages.length)
      return fauxAssistantMessage('Desk saw the CLI turn and replied.')
    },
  ])

  const cookie = await pair()
  const sessionId = await newSession(cookie)
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Hello from Desk', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')

  const beforeMessages = ((await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] })
    .messages
  const firstIds = beforeMessages.map((m) => m.id)
  const file = getPiSessionFile(desk.db, sessionId)!
  const cursorBefore = getPiSyncState(desk.db, sessionId)!
  expect(cursorBefore.offset).toBeGreaterThan(0)

  // Simulate user continuing the same session in the terminal `pi -c` CLI!
  const cli = SessionManager.open(file)
  cli.appendMessage({
    role: 'user',
    content: 'Follow-up from terminal CLI',
    timestamp: Date.now() + 100,
  })
  cli.appendMessage(fauxAssistantMessage('Reply from terminal CLI.', { timestamp: Date.now() + 200 }))
  cli.appendSessionInfo('Renamed in CLI')

  // Reading messages incrementally parses only the appended tail, keeping original row IDs intact!
  const synced = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as {
    session: SessionDTO
    messages: MessageDTO[]
  }
  expect(synced.session.title).toBe('Renamed in CLI')
  expect(synced.messages.slice(0, firstIds.length).map((m) => m.id)).toEqual(firstIds)
  expect(synced.messages.slice(firstIds.length).map((m) => [m.role, m.content])).toEqual([
    ['user', 'Follow-up from terminal CLI'],
    ['assistant', 'Reply from terminal CLI.'],
  ])
  const cursorAfter = getPiSyncState(desk.db, sessionId)!
  expect(cursorAfter.offset).toBeGreaterThan(cursorBefore.offset)
  expect(cursorAfter.leafId).toBe(cli.getLeafId())

  // Now reply again from Desk: Live session detects the external file change, reloads leafId,
  // and does NOT fork over the terminal turns!
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Back on Desk', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')

  // system + Desk user + Desk assistant + CLI user + CLI assistant + Desk user = at least 6 messages in LLM context.
  expect(seenContextLengths[0]).toBeGreaterThanOrEqual(6)

  const finalCheck = SessionManager.open(file)
  const branchTexts = finalCheck.getBranch().flatMap((e) => {
    if (e.type !== 'message') return []
    const msg = e.message
    if (msg.role !== 'user' && msg.role !== 'assistant') return []
    const text =
      typeof msg.content === 'string'
        ? msg.content
        : msg.content.map((p) => ('text' in p && typeof p.text === 'string' ? p.text : '')).join('')
    return [text]
  })
  expect(branchTexts).toEqual([
    'Hello from Desk',
    'First reply from Desk.',
    'Follow-up from terminal CLI',
    'Reply from terminal CLI.',
    'Back on Desk',
    'Desk saw the CLI turn and replied.',
  ])
})

test('in-place CLI branching (/tree) falls back to full active-branch rebuild cleanly', async () => {
  const sharedDir = ensurePiProjectSessionDir(workspace, agentDir)
  const cli = SessionManager.create(workspace, sharedDir)
  const rootUserId = cli.appendMessage({ role: 'user', content: 'Root question', timestamp: 1_700_000_010_000 })
  const rootAssistantId = cli.appendMessage(fauxAssistantMessage('Root answer', { timestamp: 1_700_000_011_000 }))
  cli.appendMessage({ role: 'user', content: 'Abandoned path', timestamp: 1_700_000_012_000 })
  cli.appendMessage(fauxAssistantMessage('Abandoned reply', { timestamp: 1_700_000_013_000 }))

  const cookie = await pair()
  const { sessions } = (await getJson('/api/sessions', cookie)) as { sessions: SessionDTO[] }
  const sessionId = sessions[0]!.id
  const initial = ((await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] })
    .messages
  expect(initial.map((m) => m.content)).toEqual(['Root question', 'Root answer', 'Abandoned path', 'Abandoned reply'])

  // User branches back to `rootAssistantId` in the CLI and goes in a new direction.
  expect(rootUserId).toBeTruthy()
  cli.branch(rootAssistantId)
  cli.appendMessage({ role: 'user', content: 'New branch question', timestamp: 1_700_000_020_000 })
  cli.appendMessage(fauxAssistantMessage('New branch answer', { timestamp: 1_700_000_021_000 }))

  const afterBranch = ((await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] })
    .messages
  expect(afterBranch.map((m) => m.content)).toEqual([
    'Root question',
    'Root answer',
    'New branch question',
    'New branch answer',
  ])
})

test('CLI sessions from other folders on the machine auto-register their project workspace, and partial trailing lines wait safely', async () => {
  const otherWorkspace = join(dir, 'other-repo')
  mkdirSync(otherWorkspace)
  writeFileSync(join(otherWorkspace, 'README.md'), '# Other\n')

  const otherSharedDir = ensurePiProjectSessionDir(otherWorkspace, agentDir)
  const cli = SessionManager.create(otherWorkspace, otherSharedDir)
  cli.appendMessage({ role: 'user', content: 'Hello other repo', timestamp: 1_700_000_050_000 })
  cli.appendMessage(fauxAssistantMessage('Hi from other repo!', { timestamp: 1_700_000_051_000 }))
  const file = cli.getSessionFile()!

  const cookie = await pair()
  const { sessions } = (await getJson('/api/sessions', cookie)) as { sessions: SessionDTO[] }
  expect(sessions).toHaveLength(1)
  expect(sessions[0]!.projectName).toBe('other-repo')

  const { projects } = (await getJson('/api/projects', cookie)) as { projects: ProjectDTO[] }
  expect(projects.map((p) => p.name)).toContain('other-repo')

  // Simulate a CLI process mid-write (a partial JSON line without trailing newline).
  const partialLine = '{"type":"message","id":"half9999","parentId":'
  appendFileSync(file, partialLine)
  const midWrite = ((await getJson(`/api/sessions/${sessions[0]!.id}/messages`, cookie)) as { messages: MessageDTO[] })
    .messages
  expect(midWrite.map((m) => m.content)).toEqual(['Hello other repo', 'Hi from other repo!'])

  // Renaming from Desk writes `session_info` back to the shared `.jsonl` when clean.
  const renameSessionId = await newSession(cookie, 'Initial')
  faux.setResponses([fauxAssistantMessage('Ack.')])
  await post(`/api/sessions/${renameSessionId}/messages`, { content: 'Start file', model: MODEL }, cookie)
  await waitForSession(renameSessionId, cookie, (s) => s.status === 'settled')
  const patchRes = await desk.app.request(
    `/api/sessions/${renameSessionId}`,
    {
      method: 'PATCH',
      headers: { 'content-type': 'application/json', cookie },
      body: JSON.stringify({ title: 'Synced Title' }),
    },
    from(LOCAL),
  )
  expect(patchRes.status).toBe(200)
  const reopened = SessionManager.open(getPiSessionFile(desk.db, renameSessionId)!)
  expect(reopened.getSessionName()).toBe('Synced Title')
})

test('full branch rebuild preserves user attachments even when earlier user messages had none', async () => {
  faux.setResponses([fauxAssistantMessage('First answer.'), fauxAssistantMessage('Saw the image.')])
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='

  // Message 0 has NO attachments; message 1 HAS a Desk-saved attachment.
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Plain text first', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  const sentImg = await post(
    `/api/sessions/${sessionId}/messages`,
    {
      content: 'Look at this screenshot',
      model: MODEL,
      images: [{ mimeType: 'image/png', data: png, name: 'shot.png' }],
    },
    cookie,
  )
  expect(sentImg.status).toBe(202)
  const originalAttId = ((await sentImg.json()) as { userMessage: MessageDTO }).userMessage.attachments[0]!.id
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')

  // Trigger a full branch rebuild via CLI `/tree` branch after the second turn.
  const file = getPiSessionFile(desk.db, sessionId)!
  const cli = SessionManager.open(file)
  const leafBefore = cli.getLeafId()!
  cli.appendMessage({ role: 'user', content: 'Side branch', timestamp: Date.now() + 100 })
  cli.branch(leafBefore)
  cli.appendMessage({ role: 'user', content: 'Main branch continuation', timestamp: Date.now() + 200 })

  const { messages } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] }
  const imgMsg = messages.find((m) => m.role === 'user' && m.content === 'Look at this screenshot')
  expect(imgMsg?.attachments).toHaveLength(1)
  expect(imgMsg?.attachments[0]!.id).toBe(originalAttId)
})

test('context usage reports the fill and the spend, from pi while loaded and from the file after a restart', async () => {
  faux.setResponses([fauxAssistantMessage('Counted.')])
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Count my tokens', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')

  type Usage = { usage: ContextUsageDTO | null }
  const loaded = ((await getJson(`/api/sessions/${sessionId}/context`, cookie)) as Usage).usage
  expect(loaded?.model).toBe(MODEL)
  expect(loaded?.contextWindow).toBeGreaterThan(0)
  expect(loaded?.tokens).toBeGreaterThan(0)
  expect(loaded?.lastResponse).toBeTruthy()
  expect(loaded?.totals?.output).toBeGreaterThan(0)
  expect(loaded?.compactions).toBe(0)

  await desk.close()
  desk = open()
  const cookieAgain = await pair()
  const fromFile = ((await getJson(`/api/sessions/${sessionId}/context`, cookieAgain)) as Usage).usage
  expect(fromFile?.model).toBe(MODEL)
  expect(fromFile?.contextWindow).toBe(loaded!.contextWindow)
  expect(fromFile?.tokens).toBe(loaded!.tokens)
  expect(fromFile?.totals).toEqual(loaded!.totals)
})

test('forking a reply makes a new chat with the history up to that turn, and leaves the original alone', async () => {
  faux.setResponses([fauxAssistantMessage('First answer.'), fauxAssistantMessage('Second answer.')])
  const cookie = await pair()
  const sessionId = await newSession(cookie, 'Original')
  await post(`/api/sessions/${sessionId}/messages`, { content: 'First question', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Second question', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')

  type Messages = { messages: MessageDTO[] }
  const original = ((await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as Messages).messages
  const firstAnswer = original.find((m) => m.content === 'First answer.')!
  expect(firstAnswer.projection?.sourceEntryId).toBeTruthy()

  const response = await post(`/api/sessions/${sessionId}/fork`, { messageId: firstAnswer.id }, cookie)
  expect(response.status).toBe(201)
  const fork = ((await response.json()) as { session: SessionDTO }).session
  expect(fork.id).not.toBe(sessionId)
  expect(fork.title).toBe('Original (fork)')

  const forked = ((await getJson(`/api/sessions/${fork.id}/messages`, cookie)) as Messages).messages
  expect(forked.map((m) => m.content)).toEqual(['First question', 'First answer.'])
  expect(getPiSessionFile(desk.db, fork.id)).not.toBe(getPiSessionFile(desk.db, sessionId))
  const after = ((await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as Messages).messages
  expect(after.map((m) => m.content)).toEqual(original.map((m) => m.content))

  // The fork goes its own way: its next turn builds on the first answer only.
  let seen: string[] = []
  faux.setResponses([
    (context) => {
      seen = context.messages.flatMap((m) =>
        m.role === 'user' && Array.isArray(m.content)
          ? m.content.flatMap((part) => (part.type === 'text' ? [part.text] : []))
          : m.role === 'user' && typeof m.content === 'string'
            ? [m.content]
            : [],
      )
      return fauxAssistantMessage('Forked answer.')
    },
  ])
  await post(`/api/sessions/${fork.id}/messages`, { content: 'Fork question', model: MODEL }, cookie)
  await waitForSession(fork.id, cookie, (s) => s.status === 'settled')
  expect(seen).toEqual(['First question', 'Fork question'])

  const missing = await post(`/api/sessions/${sessionId}/fork`, { messageId: 'nope' }, cookie)
  expect(missing.status).toBe(404)
})

test('forking without a reply copies the whole chat up to its latest turn', async () => {
  faux.setResponses([fauxAssistantMessage('First answer.'), fauxAssistantMessage('Second answer.')])
  const cookie = await pair()
  const sessionId = await newSession(cookie, 'Whole')
  const empty = await post(`/api/sessions/${sessionId}/fork`, {}, cookie)
  expect(empty.status).toBe(409)
  for (const content of ['First question', 'Second question']) {
    await post(`/api/sessions/${sessionId}/messages`, { content, model: MODEL }, cookie)
    await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  }

  const response = await post(`/api/sessions/${sessionId}/fork`, {}, cookie)
  expect(response.status).toBe(201)
  const fork = ((await response.json()) as { session: SessionDTO }).session
  expect(fork.title).toBe('Whole (fork)')
  const forked = ((await getJson(`/api/sessions/${fork.id}/messages`, cookie)) as { messages: MessageDTO[] }).messages
  expect(forked.map((m) => m.content)).toEqual(['First question', 'First answer.', 'Second question', 'Second answer.'])
})

function from(address: string) {
  return { requestIP: () => ({ address, family: 'IPv4', port: 0 }) }
}

test('a user message with a files footer shows its text, and its files as cards', async () => {
  const sharedDir = ensurePiProjectSessionDir(workspace, agentDir)
  const cli = SessionManager.create(workspace, sharedDir)
  const footer = [
    '<attachments>',
    '- .agentone/attachments/att_abc123/report (final).pdf (1.2 MB, application/pdf)',
    '- .agentone/attachments/att_def456/page.html (512 B, text/html)',
    '</attachments>',
  ].join('\n')
  cli.appendMessage({
    role: 'user',
    content: [{ type: 'text', text: `Summarize the report\n\n${footer}` }],
    timestamp: 1_700_000_001_000,
  })
  cli.appendMessage(fauxAssistantMessage('Done.', { timestamp: 1_700_000_002_000 }))

  const cookie = await pair()
  const { sessions } = (await getJson('/api/sessions', cookie)) as { sessions: SessionDTO[] }
  expect(sessions[0]!.title).toBe('Summarize the report')
  const read = async () =>
    ((await getJson(`/api/sessions/${sessions[0]!.id}/messages`, cookie)) as { messages: MessageDTO[] }).messages
  const messages = await read()
  expect(messages[0]!.content).toBe('Summarize the report')
  expect(messages[0]!.attachments).toEqual([
    {
      id: 'att_abc123',
      mimeType: 'application/pdf',
      name: 'report (final).pdf',
      size: Math.round(1.2 * 1024 * 1024),
      path: '.agentone/attachments/att_abc123/report (final).pdf',
    },
    {
      id: 'att_def456',
      mimeType: 'text/html',
      name: 'page.html',
      size: 512,
      path: '.agentone/attachments/att_def456/page.html',
    },
  ])

  // Read again after more lines: the rows are complete as they are, so nothing is rebuilt.
  cli.appendMessage({ role: 'user', content: [{ type: 'text', text: 'And again' }], timestamp: 1_700_000_003_000 })
  cli.appendMessage(fauxAssistantMessage('Again.', { timestamp: 1_700_000_004_000 }))
  const before = messages[0]!.id
  await getJson('/api/sessions', cookie)
  const after = await read()
  expect(after.map((m) => m.content)).toEqual(['Summarize the report', 'Done.', 'And again', 'Again.'])
  expect(after[0]!.id).toBe(before)
})

async function pair() {
  let response = await post('/auth/register', {
    email: 'owner@example.com',
    password: 'correct-horse-battery',
    label: 'Laptop',
  })
  if (response.status === 403) {
    response = await post('/auth/login', {
      email: 'owner@example.com',
      password: 'correct-horse-battery',
      label: 'Laptop',
    })
  }
  expect(response.ok).toBe(true)
  const raw = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? ''
  return raw.split(';')[0] ?? ''
}

async function newSession(cookie: string, title?: string): Promise<string> {
  const { projects } = (await getJson('/api/projects', cookie)) as { projects: ProjectDTO[] }
  const created = await post('/api/sessions', { projectId: projects[0]!.id, title }, cookie)
  expect(created.status).toBe(201)
  return ((await created.json()) as { session: SessionDTO }).session.id
}

function post(path: string, body: unknown, cookie?: string) {
  const headers = new Headers({ 'content-type': 'application/json' })
  if (cookie) headers.set('cookie', cookie)
  return desk.app.request(path, { method: 'POST', headers, body: JSON.stringify(body) }, from(LOCAL))
}

async function getJson(path: string, cookie: string): Promise<unknown> {
  const res = await desk.app.request(path, { headers: { cookie } }, from(LOCAL))
  expect(res.status).toBe(200)
  return res.json()
}

async function waitForSession(id: string, cookie: string, predicate: (session: SessionDTO) => boolean) {
  const started = Date.now()
  for (;;) {
    const payload = (await getJson('/api/sessions', cookie)) as { sessions: SessionDTO[] }
    const session = payload.sessions.find((item) => item.id === id)
    if (session && predicate(session)) return session
    if (Date.now() - started > 8_000) throw new Error(`session ${id} did not reach expected state`)
    await new Promise((r) => setTimeout(r, 10))
  }
}
