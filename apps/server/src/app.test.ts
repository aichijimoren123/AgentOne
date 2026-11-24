import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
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
import { mergeSnapshot, orderMessages, replaceProjection, upsertMessage } from '../../web/src/lib/transcript'
import type { AdminCodeNotice } from './admin.ts'
import { localTransport, type Transport } from './remote.ts'
import type { MessageDTO, SessionDTO } from './types.ts'

type Desk = ReturnType<typeof createApp>

const MODEL = 'faux/faux-1'
const LOCAL = '127.0.0.1'
const PHONE = '192.168.1.23'

let desk: Desk
let dir: string
let workspace: string
let faux: FauxProviderHandle
let runtime: ModelRuntime
let adminCodes: AdminCodeNotice[]
/** Scripts the remote transport ran, per host. The stand-in host is this machine's sh. */
let remoteRuns: { host: string; script: string }[]
/** pi's folder as `getAgentDir()` sees it, set by test-preload.ts. */
const preloadAgentDir = process.env.PI_CODING_AGENT_DIR

beforeEach(async () => {
  adminCodes = []
  remoteRuns = []
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-'))
  // pi's MCP extension reads mcp.json from `getAgentDir()`: make that the desk's pi folder below.
  process.env.PI_CODING_AGENT_DIR = join(dir, 'pi-agent')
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
  process.env.PI_CODING_AGENT_DIR = preloadAgentDir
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
    onAdminCode(notice) {
      adminCodes.push(notice)
    },
    remoteTransport: standInHost,
  })
}

function standInHost(host: string): Transport {
  if (host === 'offline') {
    return {
      label: host,
      loginShell: true,
      run: async () => ({
        code: 255,
        stdout: Buffer.alloc(0),
        stderr: Buffer.from('ssh: connect to host offline port 22: Connection refused'),
      }),
    }
  }
  const local = localTransport(host)
  return {
    ...local,
    run: (script, options) => {
      remoteRuns.push({ host, script })
      return local.run(script, options)
    },
  }
}

/** A folder standing in for one on an SSH host. */
function remoteFolder() {
  const folder = join(dir, 'devbox', 'app')
  mkdirSync(folder, { recursive: true })
  writeFileSync(join(folder, 'notes.txt'), 'remote first line\nremote second line\n')
  return realpathSync(folder)
}

async function newRemoteSession(cookie: string, approvalMode = 'ask') {
  const folder = remoteFolder()
  const created = await post('/api/projects', { name: 'Devbox app', host: 'devbox', workspacePath: folder }, cookie)
  expect(created.status).toBe(201)
  const { project } = await readJson(created)
  const session = await post('/api/sessions', { projectId: project.id, approvalMode }, cookie)
  expect(session.status).toBe(201)
  return { folder, sessionId: (await readJson(session)).session.id as string }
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

test('models list their thinking levels and messages take one', async () => {
  faux.setResponses([fauxAssistantMessage('Thought about it.')])
  const cookie = await pair()
  const models = await getJson('/api/models', cookie)
  const faux1 = models.models.find((model: { id: string }) => model.id === MODEL)
  expect(Array.isArray(faux1.thinkingLevels)).toBe(true)
  expect(faux1.thinkingLevels[0]).toBe('off')

  const sessionId = await newSession(cookie)
  const bad = await post(
    `/api/sessions/${sessionId}/messages`,
    { content: 'Hi', model: MODEL, thinkingLevel: 'extreme' },
    cookie,
  )
  expect(bad.status).toBe(400)
  const sent = await post(
    `/api/sessions/${sessionId}/messages`,
    { content: 'Hi', model: MODEL, thinkingLevel: 'high' },
    cookie,
  )
  expect(sent.status).toBe(202)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  expect(messages.at(-1).content).toBe('Thought about it.')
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
  const sent = await post(
    `/api/sessions/${sessionId}/messages`,
    { content: 'What is in notes.txt?', model: MODEL },
    cookie,
  )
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

test('local message tool is loaded, renders separate rows, and keeps the Pi transcript canonical', async () => {
  let sawTool = false
  let sawAck = false
  let assistantCalls = 0
  faux.setResponses([
    (context) => {
      sawTool = context.messages.some(
        (message) => message.role === 'system' && message.toolsAdded?.some((tool) => tool.name === 'send_message'),
      )
      return fauxAssistantMessage(
        [
          fauxText('First'),
          fauxToolCall('send_message', { text: 'First' }, { id: 'first' }),
          fauxToolCall('read', { path: 'notes.txt' }, { id: 'read-notes' }),
          fauxToolCall('send_message', { text: 'Second' }, { id: 'second' }),
          fauxText('Tail'),
        ],
        { stopReason: 'toolUse' },
      )
    },
    (context) => {
      const assistants = context.messages.filter((message) => message.role === 'assistant')
      assistantCalls = assistants.length
      sawAck = context.messages.some(
        (message) =>
          message.role === 'toolResult' &&
          message.toolName === 'send_message' &&
          message.content.some((part) => part.type === 'text' && part.text === 'ok'),
      )
      return fauxAssistantMessage('Done.')
    },
  ])
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  const stream = await readEvents(
    `/api/sessions/${sessionId}/stream`,
    cookie,
    (text) => text.includes('Done.') && /"type":"session","session":\{[^\n]*"status":"settled"/.test(text),
  )
  try {
    await post(`/api/sessions/${sessionId}/messages`, { content: 'Send two lines', model: MODEL }, cookie)
    await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
    const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
    expect(sawTool).toBe(true)
    expect(sawAck).toBe(true)
    expect(assistantCalls).toBe(1)
    expect(messages.map((message: MessageDTO) => message.role)).toEqual([
      'user',
      'assistant',
      'tool',
      'assistant',
      'assistant',
      'assistant',
    ])
    expect(
      messages
        .filter((message: MessageDTO) => message.role === 'assistant')
        .map((message: MessageDTO) => message.content),
    ).toEqual(['First', 'Second', 'Tail', 'Done.'])
    expect(
      messages.filter((message: MessageDTO) => message.role === 'tool').map((message: MessageDTO) => message.toolName),
    ).toEqual(['read'])
    expect(messages[2].toolStatus).toBe('done')
    expect(new Set(messages.slice(1, 5).map((message: MessageDTO) => message.projection?.sourceId)).size).toBe(1)
    expect(messages[5].projection.sourceId).not.toBe(messages[1].projection.sourceId)
    expect(messages[2].content).toContain('second line')
    expect(messages.slice(1).every((message: MessageDTO) => message.projection?.sourceEntryId)).toBe(true)
    const { text } = await stream.done
    expect(text).toContain('event: projection')
    expect(text).toContain('retractedIds')
    expect(text).not.toContain('"toolName":"send_message"')
    expect(text).not.toContain('"content":"ok"')
    let replay: MessageDTO[] = []
    for (const frame of text.split('\n\n')) {
      const kind = frame.match(/^event: (.+)$/m)?.[1]
      const json = frame.match(/^data: (.+)$/m)?.[1]
      if (!json) continue
      const payload = JSON.parse(json)
      if (kind === 'snapshot') replay = mergeSnapshot(replay, payload.messages)
      else if (kind === 'upsert') replay = upsertMessage(replay, payload.message)
      else if (kind === 'projection') replay = replaceProjection(replay, payload)
    }
    expect(orderMessages(replay)).toEqual(messages)
    const before = messages.map((message: MessageDTO) => ({
      id: message.id,
      content: message.content,
      order: message.order,
    }))
    await desk.close()
    desk = open()
    const after = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
    expect(
      after.messages.map((message: MessageDTO) => ({ id: message.id, content: message.content, order: message.order })),
    ).toEqual(before)
  } finally {
    await stream.close()
  }
})

test('a message appears at argument completion before message_end; abort never reveals a partial next call', async () => {
  faux = fauxProvider({ tokensPerSecond: 100, tokenSize: { min: 5, max: 5 } })
  runtime.registerNativeProvider(faux.provider)
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxToolCall('send_message', { text: 'Visible now' }, { id: 'ready' }),
        fauxToolCall('send_message', { text: 'unfinished '.repeat(2_000) }, { id: 'partial' }),
      ],
      { stopReason: 'toolUse' },
    ),
  ])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/messages`, { content: 'Hi', model: MODEL }, cookie)
  const visible = await waitForMessage(id, cookie, (message) => message.content === 'Visible now')
  expect(visible.status).toBe('streaming')
  expect(visible.projection?.sourceEntryId).toBeNull()
  expect((await post(`/api/sessions/${id}/abort`, {}, cookie)).status).toBe(200)
  await waitForSession(id, cookie, (session) => session.status === 'settled')
  const { messages } = await getJson(`/api/sessions/${id}/messages`, cookie)
  expect(messages.filter((message: MessageDTO) => message.role === 'tool')).toEqual([])
  expect(messages.some((message: MessageDTO) => message.content.includes('unfinished'))).toBe(false)
  expect(messages.some((message: MessageDTO) => message.content === 'Visible now')).toBe(true)
  expect(messages.every((message: MessageDTO) => message.status === 'complete')).toBe(true)
  await desk.close()
  desk = open()
  const restored = await getJson(`/api/sessions/${id}/messages`, cookie)
  expect(restored.messages).toEqual(messages)
})

test('automatic retries keep attempt sources separate and do not duplicate successful message rows', async () => {
  mkdirSync(join(dir, 'pi-agent'), { recursive: true })
  writeFileSync(
    join(dir, 'pi-agent', 'settings.json'),
    JSON.stringify({ retry: { enabled: true, maxRetries: 1, baseDelayMs: 1, maxAgentDelayMs: 1 } }),
  )
  faux.setResponses([
    fauxAssistantMessage('partial attempt', { stopReason: 'error', errorMessage: '503 overloaded' }),
    fauxAssistantMessage(fauxToolCall('send_message', { text: 'Recovered' }, { id: 'retry-message' }), {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage('Done after retry.'),
  ])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/messages`, { content: 'Hi', model: MODEL }, cookie)
  await waitForSession(id, cookie, (session) => session.status === 'settled')
  const { messages } = await getJson(`/api/sessions/${id}/messages`, cookie)
  expect(messages.filter((message: MessageDTO) => message.content === 'Recovered')).toHaveLength(1)
  expect(messages.at(-1).content).toBe('Done after retry.')
  expect(
    new Set(
      messages
        .filter((message: MessageDTO) => message.projection)
        .map((message: MessageDTO) => message.projection?.sourceId),
    ).size,
  ).toBe(3)
  expect(messages.filter((message: MessageDTO) => message.role === 'tool')).toEqual([])
  expect(
    messages
      .slice(1)
      .every((message: MessageDTO) => message.projection?.sourceEntryId && message.status === 'complete'),
  ).toBe(true)
})

test('a reply sent one message per step ends at the message marked last, with no further model call', async () => {
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('send_message', { text: 'Hi there' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage([fauxToolCall('send_message', { text: 'I am the desk agent' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage([fauxToolCall('send_message', { text: 'What shall we do?', last: true })], {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage('This must never be asked for.'),
  ])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/messages`, { content: 'Say hi in three messages', model: MODEL }, cookie)
  await waitForSession(id, cookie, (session) => session.status === 'settled')
  const { messages } = await getJson(`/api/sessions/${id}/messages`, cookie)
  expect(messages.map((message: MessageDTO) => [message.role, message.content])).toEqual([
    ['user', 'Say hi in three messages'],
    ['assistant', 'Hi there'],
    ['assistant', 'I am the desk agent'],
    ['assistant', 'What shall we do?'],
  ])
  expect(faux.getPendingResponseCount()).toBe(1)
})

test('last only ends the turn when the step is messages only', async () => {
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall('send_message', { text: 'Reading it', last: true }), fauxToolCall('read', { path: 'notes.txt' })],
      { stopReason: 'toolUse' },
    ),
    fauxAssistantMessage('It has two lines.'),
  ])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/messages`, { content: 'Read notes', model: MODEL }, cookie)
  await waitForSession(id, cookie, (session) => session.status === 'settled')
  const { messages } = await getJson(`/api/sessions/${id}/messages`, cookie)
  expect(messages.at(-1).content).toBe('It has two lines.')
  expect(faux.getPendingResponseCount()).toBe(0)
})

test('an empty error reply right after the messages ends the turn quietly, without retrying', async () => {
  mkdirSync(join(dir, 'pi-agent'), { recursive: true })
  writeFileSync(
    join(dir, 'pi-agent', 'settings.json'),
    JSON.stringify({ retry: { enabled: true, maxRetries: 3, baseDelayMs: 1, maxAgentDelayMs: 1 } }),
  )
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall('send_message', { text: 'One' }), fauxToolCall('send_message', { text: 'Two' })],
      { stopReason: 'toolUse' },
    ),
    fauxAssistantMessage('', { stopReason: 'error', errorMessage: '502 an empty reply, you can retry your request' }),
    fauxAssistantMessage([fauxToolCall('send_message', { text: 'One' })], { stopReason: 'toolUse' }),
  ])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/messages`, { content: 'Two messages', model: MODEL }, cookie)
  await waitForSession(id, cookie, (session) => session.status === 'settled')
  await new Promise((resolve) => setTimeout(resolve, 50))
  const { messages } = await getJson(`/api/sessions/${id}/messages`, cookie)
  expect(messages.map((message: MessageDTO) => message.content)).toEqual(['Two messages', 'One', 'Two'])
  expect(faux.getPendingResponseCount()).toBe(1)

  // A genuine failure that is not right after messages still shows.
  faux.setResponses([fauxAssistantMessage('', { stopReason: 'error', errorMessage: 'bad request' })])
  await post(`/api/sessions/${id}/messages`, { content: 'Again', model: MODEL }, cookie)
  await waitForSession(id, cookie, (session) => session.status === 'settled')
  const after = await getJson(`/api/sessions/${id}/messages`, cookie)
  expect(after.messages.at(-1).content).toContain('The model returned an error')
})

test('ordinary multi-block text keeps the old empty joiner without message tools', async () => {
  faux.setResponses([fauxAssistantMessage([fauxText('one'), fauxText('two')])])
  const cookie = await pair()
  const id = await newSession(cookie)
  await post(`/api/sessions/${id}/messages`, { content: 'Hi', model: MODEL }, cookie)
  await waitForSession(id, cookie, (session) => session.status === 'settled')
  const { messages } = await getJson(`/api/sessions/${id}/messages`, cookie)
  expect(messages.map((message: MessageDTO) => message.content)).toEqual(['Hi', 'onetwo'])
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
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('write', { path: 'x.txt', content: 'x' })], { stopReason: 'toolUse' }),
  ])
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

  // A project whose folder was deleted after it was added.
  const goneDir = join(dir, 'gone')
  mkdirSync(goneDir)
  const created = await post('/api/projects', { name: 'Gone', workspacePath: goneDir }, cookie)
  const project = (await readJson(created)).project
  rmSync(goneDir, { recursive: true })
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

test('projects and session titles can be created and deleted', async () => {
  const cookie = await pair()
  const created = await post('/api/projects', { name: 'Widget', workspacePath: workspace }, cookie)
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

  const deleted = await desk.app.request(`/api/sessions/${sessionId}`, {
    method: 'DELETE',
    headers: { cookie },
  })
  expect(deleted.status).toBe(200)
  const missing = await desk.app.request(`/api/sessions/${sessionId}/messages`, {
    headers: { cookie },
  })
  expect(missing.status).toBe(404)
})

test('a browser on this machine is local, and a forwarded or remote one is not', async () => {
  const cookie = await pair()
  expect((await getJson('/api/me', cookie)).local).toBe(true)
  expect((await getJson('/api/me', cookie, '::ffff:127.0.0.1')).local).toBe(true)
  expect((await getJson('/api/me', cookie, PHONE)).local).toBe(false)
  // Through the Vite proxy: loopback socket, real client appended last.
  expect((await getJson('/api/me', cookie, LOCAL, { 'x-forwarded-for': PHONE })).local).toBe(false)
  expect((await getJson('/api/me', cookie, LOCAL, { 'x-forwarded-for': `127.0.0.1, ${PHONE}` })).local).toBe(false)
  expect((await getJson('/api/me', cookie, LOCAL, { 'x-forwarded-for': '127.0.0.1' })).local).toBe(true)
  // A device talking to the server directly cannot claim to be local.
  expect((await getJson('/api/me', cookie, PHONE, { 'x-forwarded-for': '127.0.0.1' })).local).toBe(false)
  const me = await getJson('/api/me', cookie)
  expect(me.agentDir).toBe(join(dir, 'pi-agent'))
})

test('an admin action from another device needs the terminal code, once, for that exact request', async () => {
  const cookie = await pair('Phone')
  const body = { name: 'Widget', workspacePath: workspace }
  const phone = { address: PHONE }

  const first = await post('/api/projects', body, cookie, phone)
  expect(first.status).toBe(403)
  const challenge = (await readJson(first)).challenge
  expect(adminCodes).toHaveLength(1)
  expect(adminCodes[0].device).toBe('Phone')
  expect(adminCodes[0].operation).toContain('project')
  const code = adminCodes[0].code

  const withCode = (value: string, id = challenge.id) => ({
    ...phone,
    headers: { 'x-agent-desk-admin-challenge': id, 'x-agent-desk-admin-code': value },
  })

  const wrong = await post('/api/projects', body, cookie, withCode('AAA-AAA'))
  expect(wrong.status).toBe(403)
  expect((await readJson(wrong)).code).toBe('admin_code_invalid')

  // The right code cannot approve a different request.
  const swapped = await post('/api/projects', { ...body, workspacePath: dir }, cookie, withCode(code))
  expect(swapped.status).toBe(403)
  expect((await readJson(swapped)).code).toBe('admin_confirmation_required')
  expect(adminCodes).toHaveLength(2)
  const second = adminCodes[1].code
  const secondId = (await readJson(await post('/api/projects', body, cookie, phone))).challenge.id
  // Asking again replaced that challenge too.
  expect(adminCodes).toHaveLength(3)
  const third = adminCodes[2].code
  expect(third).not.toBe(second)

  const ok = await post('/api/projects', body, cookie, withCode(third, secondId))
  expect(ok.status).toBe(201)
  const reused = await post('/api/projects', body, cookie, withCode(third, secondId))
  expect(reused.status).toBe(403)

  // This machine needs no code.
  const local = await post('/api/projects', { name: 'Local', workspacePath: workspace }, cookie)
  expect(local.status).toBe(201)
})

test('five wrong admin codes burn the challenge', async () => {
  const cookie = await pair()
  const body = { name: 'X', workspacePath: workspace }
  const first = await post('/api/projects', body, cookie, { address: PHONE })
  const { id } = (await readJson(first)).challenge
  const attempt = () =>
    post('/api/projects', body, cookie, {
      address: PHONE,
      headers: { 'x-agent-desk-admin-challenge': id, 'x-agent-desk-admin-code': 'ZZZ-ZZZ' },
    })
  for (let i = 0; i < 4; i += 1) expect((await readJson(await attempt())).code).toBe('admin_code_invalid')
  const last = await readJson(await attempt())
  expect(last.code).toBe('admin_confirmation_required')
  expect(last.challenge.id).not.toBe(id)
  const stale = await post('/api/projects', body, cookie, {
    address: PHONE,
    headers: { 'x-agent-desk-admin-challenge': id, 'x-agent-desk-admin-code': adminCodes[0].code },
  })
  expect(stale.status).toBe(403)
})

test('trusting paired devices lets another device act without a code, and only this machine can turn it on', async () => {
  const cookie = await pair('Phone')
  const phone = { address: PHONE }
  const body = { name: 'Widget', workspacePath: workspace }

  expect((await getJson('/api/security', cookie)).trustPairedDevices).toBe(false)
  expect((await getJson('/api/me', cookie, PHONE)).trustPairedDevices).toBe(false)

  // A remote device cannot switch the gate off for itself.
  const remoteOn = await post('/api/security', { trustPairedDevices: true }, cookie, { ...phone, method: 'PUT' })
  expect(remoteOn.status).toBe(403)
  expect((await post('/api/projects', body, cookie, phone)).status).toBe(403)
  expect(adminCodes).toHaveLength(1)

  const bad = await post('/api/security', { trustPairedDevices: 'yes' }, cookie, { method: 'PUT' })
  expect(bad.status).toBe(400)

  const localOn = await post('/api/security', { trustPairedDevices: true }, cookie, { method: 'PUT' })
  expect(localOn.status).toBe(200)
  expect((await getJson('/api/me', cookie, PHONE)).trustPairedDevices).toBe(true)

  const created = await post('/api/projects', body, cookie, phone)
  expect(created.status).toBe(201)
  const { projects } = await getJson('/api/projects', cookie)
  const raised = await post('/api/sessions', { projectId: projects[0].id, approvalMode: 'full' }, cookie, phone)
  expect(raised.status).toBe(201)
  expect(adminCodes).toHaveLength(1)

  // Any device may turn it back off, and the code is required again.
  const remoteOff = await post('/api/security', { trustPairedDevices: false }, cookie, { ...phone, method: 'PUT' })
  expect(remoteOff.status).toBe(200)
  expect((await post('/api/projects', { ...body, name: 'Again' }, cookie, phone)).status).toBe(403)
  expect(adminCodes).toHaveLength(2)
})

test('trusting paired devices survives a restart and never admits an unpaired browser', async () => {
  const cookie = await pair()
  expect((await post('/api/security', { trustPairedDevices: true }, cookie, { method: 'PUT' })).status).toBe(200)
  await desk.close()
  desk = open()
  expect((await getJson('/api/security', cookie)).trustPairedDevices).toBe(true)

  const stranger = await post('/api/projects', { name: 'X', workspacePath: workspace }, undefined, { address: PHONE })
  expect(stranger.status).toBe(401)
  const peek = await desk.app.request('/api/security', {}, from(PHONE))
  expect(peek.status).toBe(401)
})

test('a remote project is checked on its host and keeps the path the host resolves', async () => {
  const cookie = await pair()
  const folder = remoteFolder()
  const created = await post(
    '/api/projects',
    { name: 'Devbox app', host: 'devbox', workspacePath: join(folder, '..', 'app') },
    cookie,
  )
  expect(created.status).toBe(201)
  const { project } = await readJson(created)
  expect(project).toMatchObject({ name: 'Devbox app', host: 'devbox', workspacePath: folder, branch: null })
  expect(remoteRuns.some((run) => run.host === 'devbox' && run.script.includes('pwd -P'))).toBe(true)

  const { projects } = await getJson('/api/projects', cookie)
  expect(projects.find((item: { id: string }) => item.id === project.id).host).toBe('devbox')
  expect(projects.find((item: { id: string }) => item.id !== project.id).host).toBeNull()
  const { commands } = await getJson(`/api/projects/${project.id}/commands`, cookie)
  expect(commands).toEqual([])

  const bad = (body: Record<string, string>) => post('/api/projects', { name: 'X', ...body }, cookie)
  const option = await bad({ host: '-oProxyCommand=touch /tmp/pwned', workspacePath: folder })
  expect(option.status).toBe(400)
  expect((await readJson(option)).error).toContain('SSH host')
  const relativePath = await bad({ host: 'devbox', workspacePath: 'app' })
  expect(relativePath.status).toBe(400)
  const missing = await bad({ host: 'devbox', workspacePath: join(folder, 'nope') })
  expect(missing.status).toBe(400)
  expect((await readJson(missing)).error).toMatch(/There is no folder at .*nope on devbox/)
  const offline = await bad({ host: 'offline', workspacePath: '/srv/app' })
  expect(offline.status).toBe(400)
  expect((await readJson(offline)).error).toContain('Connection refused')

  // Adding one from another device is an admin action like any other project.
  const phone = await post('/api/projects', { name: 'Y', host: 'devbox', workspacePath: folder }, cookie, {
    address: PHONE,
  })
  expect(phone.status).toBe(403)
})

test('a remote chat runs its tools on the host and keeps its transcript out of the pi CLI folders', async () => {
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxToolCall('read', { path: 'notes.txt' }),
        fauxToolCall('ls', {}),
        fauxToolCall('grep', { pattern: 'second' }),
      ],
      {
        stopReason: 'toolUse',
      },
    ),
    (context) => {
      // The prompt rides in the transcript's system messages.
      prompts.push(JSON.stringify(context.messages))
      return fauxAssistantMessage('Read it on the host.')
    },
  ])
  const prompts: string[] = []
  const cookie = await pair()
  const { folder, sessionId } = await newRemoteSession(cookie)
  writeFileSync(join(folder, 'AGENTS.md'), 'Remote rule: answer in haiku.\n')
  await post(`/api/sessions/${sessionId}/messages`, { content: 'What is in notes.txt?', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const tools = messages.filter((message: MessageDTO) => message.role === 'tool')
  expect(tools.map((tool: MessageDTO) => [tool.toolName, tool.toolStatus])).toEqual([
    ['read', 'done'],
    ['ls', 'done'],
    ['grep', 'done'],
  ])
  expect(tools[0].content).toContain('remote second line')
  expect(tools[1].content).toContain('notes.txt')
  expect(tools[2].content).toContain('notes.txt:2: remote second line')
  expect(remoteRuns.some((run) => run.script.includes(`cat -- '${join(folder, 'notes.txt')}'`))).toBe(true)
  expect(prompts[0]).toContain(`<cwd>\\n${folder}\\n</cwd>`)
  expect(prompts[0]).toContain('all run on that host')
  expect(prompts[0]).toContain('Remote rule: answer in haiku.')

  const remoteSessions = join(dir, 'data', 'remote-sessions')
  const transcripts = readdirSync(remoteSessions, { recursive: true }).filter((name) => String(name).endsWith('.jsonl'))
  expect(transcripts).toHaveLength(1)
  const cliSessions = join(dir, 'pi-agent', 'sessions')
  const cliDirs = existsSync(cliSessions) ? readdirSync(cliSessions) : []
  expect(cliDirs.some((name) => name.includes('devbox'))).toBe(false)
})

test('auto mode asks for every edit and command in a remote chat, and bash runs on the host once approved', async () => {
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('write', { path: 'out.txt', content: 'from the desk\n' })], {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage([fauxToolCall('bash', { command: 'pwd && cat out.txt' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Done.'),
  ])
  const cookie = await pair()
  const { folder, sessionId } = await newRemoteSession(cookie, 'auto')
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Write and check', model: MODEL }, cookie)

  const write = await waitForMessage(
    sessionId,
    cookie,
    (message) => message.toolName === 'write' && message.toolStatus === 'pending',
  )
  expect(existsSync(join(folder, 'out.txt'))).toBe(false)
  await post(`/api/tool-calls/${write.id}/decision`, { decision: 'approve' }, cookie)
  const bash = await waitForMessage(
    sessionId,
    cookie,
    (message) => message.toolName === 'bash' && message.toolStatus === 'pending',
  )
  await post(`/api/tool-calls/${bash.id}/decision`, { decision: 'approve' }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

  expect(readFileSync(join(folder, 'out.txt'), 'utf8')).toBe('from the desk\n')
  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const ran = messages.find((message: MessageDTO) => message.id === bash.id)
  expect(ran.toolStatus).toBe('done')
  expect(ran.content).toContain(folder)
  expect(ran.content).toContain('from the desk')
  expect(remoteRuns.some((run) => run.script.includes("bash -c 'pwd && cat out.txt'"))).toBe(true)
})

test('background tasks and scheduled commands are refused in a remote chat instead of running here', async () => {
  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxToolCall('start_background_task', { command: 'touch ran-here', note: 'x' }),
        fauxToolCall('create_schedule', { note: 'check disk', command: 'df -h', everyMinutes: 60 }),
      ],
      { stopReason: 'toolUse' },
    ),
    fauxAssistantMessage('Could not.'),
  ])
  const cookie = await pair()
  const { folder, sessionId } = await newRemoteSession(cookie, 'full')
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Run it in the background', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const task = messages.find((message: MessageDTO) => message.toolName === 'start_background_task')
  expect(task.content).toContain('SSH host devbox')
  const schedule = messages.find((message: MessageDTO) => message.toolName === 'create_schedule')
  expect(schedule.content).toContain('SSH host devbox')
  expect(existsSync(join(folder, 'ran-here'))).toBe(false)
  expect(existsSync(join(workspace, 'ran-here'))).toBe(false)
})

test('a remote chat whose host is unreachable says so in the transcript', async () => {
  const cookie = await pair()
  const { sessionId } = await newRemoteSession(cookie)
  // The host goes away after the project was added.
  desk.db.query(`UPDATE projects SET host = 'offline' WHERE host = 'devbox'`).run()
  faux.setResponses([fauxAssistantMessage('never reached')])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'hello', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  expect(messages.map((message: MessageDTO) => message.content).join('\n')).toContain('Could not reach offline')
})

test('devices are listed and revoking one cuts its streams', async () => {
  const laptop = await pair('Laptop')
  const phone = await pair('Phone')
  const { devices } = await getJson('/api/devices', laptop)
  expect(devices.map((device: { label: string }) => device.label).sort()).toEqual(['Laptop', 'Phone'])
  const phoneId = devices.find((device: { label: string }) => device.label === 'Phone').id
  expect(devices.find((device: { current: boolean }) => device.current).label).toBe('Laptop')

  const self = devices.find((device: { label: string }) => device.label === 'Laptop').id
  expect((await post(`/api/devices/${self}`, {}, laptop, { method: 'DELETE' })).status).toBe(400)

  const watching = await readEvents('/api/events', phone, (text) => text.includes('event: hello'))
  await watching.done
  const ended = (async () => {
    const reader = await readEvents('/api/events', phone, () => false)
    return reader.done
  })()
  await new Promise((resolve) => setTimeout(resolve, 20))

  const revoked = await post(`/api/devices/${phoneId}`, {}, laptop, { method: 'DELETE' })
  expect(revoked.status).toBe(200)
  expect((await ended).ended).toBe(true)
  await watching.close()
  const after = await desk.app.request('/api/me', { headers: { cookie: phone } }, from(LOCAL))
  expect(after.status).toBe(401)
})

test('the global stream carries chat list changes from every device', async () => {
  const cookie = await pair()
  const stream = await readEvents('/api/events', cookie, (text) => text.includes('Global check'))
  const sessionId = await newSession(cookie, 'Global check')
  const { text } = await stream.done
  expect(text).toContain('event: hello')
  expect(text).toContain('event: session')
  expect(text).toContain(sessionId)
  await stream.close()
})

test('projects report their git branch and must point at a real folder', async () => {
  const cookie = await pair()
  let { projects } = await getJson('/api/projects', cookie)
  expect(projects[0].branch).toBeNull()

  Bun.spawnSync(['git', 'init', '-q', '-b', 'trunk'], { cwd: workspace })
  ;({ projects } = await getJson('/api/projects', cookie))
  expect(projects[0].branch).toBe('trunk')

  const missing = await post('/api/projects', { name: 'Nope', workspacePath: join(dir, 'nope') }, cookie)
  expect(missing.status).toBe(400)
  const relative = await post('/api/projects', { name: 'Rel', workspacePath: 'code/app' }, cookie)
  expect(relative.status).toBe(400)
})

test('the project picker browses folders on this machine and on an SSH host', async () => {
  const cookie = await pair()
  mkdirSync(join(workspace, 'zeta'))
  mkdirSync(join(workspace, 'Alpha'))
  mkdirSync(join(workspace, '.hidden'))
  writeFileSync(join(workspace, 'file.txt'), 'not a folder\n')

  const local = await getJson(`/api/folders?path=${encodeURIComponent(workspace)}`, cookie)
  expect(local.path).toBe(realpathSync(workspace))
  expect(local.folders).toEqual(['Alpha', 'zeta'])
  expect(local.parent).toBe(realpathSync(dir))
  expect(local.home).toBe(process.env.HOME ?? '')

  // A folder on an SSH host is listed through the same script, over the host's transport.
  const folder = remoteFolder()
  mkdirSync(join(folder, 'src'))
  const remote = await getJson(`/api/folders?host=devbox&path=${encodeURIComponent(folder)}`, cookie)
  expect(remote.path).toBe(folder)
  expect(remote.folders).toEqual(['src'])
  expect(remoteRuns.some((run) => run.host === 'devbox')).toBe(true)

  const missing = await desk.app.request(
    `/api/folders?path=${encodeURIComponent(join(dir, 'nope'))}`,
    { headers: { cookie } },
    from(LOCAL),
  )
  expect(missing.status).toBe(400)
  expect((await readJson(missing)).error).toContain('no folder')

  const badHost = await desk.app.request('/api/folders?host=-oProxyCommand%3Dx', { headers: { cookie } }, from(LOCAL))
  expect(badHost.status).toBe(400)

  const offline = await desk.app.request('/api/folders?host=offline', { headers: { cookie } }, from(LOCAL))
  expect(offline.status).toBe(400)
  expect((await readJson(offline)).error).toContain('Connection refused')
})

test('an API key saved from the desk lands in auth.json and is never sent back', async () => {
  const saved = process.env.DEEPSEEK_API_KEY
  delete process.env.DEEPSEEK_API_KEY
  try {
    const cookie = await pair()
    const before = (await getJson('/api/providers', cookie)).providers
    const deepseek = before.find((provider: { id: string }) => provider.id === 'deepseek')
    expect(deepseek.configured).toBe(false)
    expect(deepseek.acceptsApiKey).toBe(true)

    // From another device it needs the terminal code.
    const remote = await post('/api/providers/deepseek/key', { key: 'sk-test-123' }, cookie, {
      method: 'PUT',
      address: PHONE,
    })
    expect(remote.status).toBe(403)

    const blank = await post('/api/providers/deepseek/key', { key: '  ' }, cookie, { method: 'PUT' })
    expect(blank.status).toBe(400)
    const ok = await post('/api/providers/deepseek/key', { key: 'sk-test-123' }, cookie, { method: 'PUT' })
    expect(ok.status).toBe(200)

    const auth = JSON.parse(await Bun.file(join(dir, 'auth.json')).text())
    expect(auth.deepseek.key).toBe('sk-test-123')
    const providersText = await (await desk.app.request('/api/providers', { headers: { cookie } }, from(LOCAL))).text()
    expect(providersText).not.toContain('sk-test-123')
    const after = JSON.parse(providersText).providers.find((provider: { id: string }) => provider.id === 'deepseek')
    expect(after.configured).toBe(true)
    expect(after.source).toBe('stored')
    const { models } = await getJson('/api/models', cookie)
    expect(models.some((model: { provider: string }) => model.provider === 'deepseek')).toBe(true)

    const removed = await post('/api/providers/deepseek/key', {}, cookie, { method: 'DELETE' })
    expect(removed.status).toBe(200)
    const gone = (await getJson('/api/providers', cookie)).providers.find(
      (provider: { id: string }) => provider.id === 'deepseek',
    )
    expect(gone.configured).toBe(false)
    const again = await post('/api/providers/deepseek/key', {}, cookie, { method: 'DELETE' })
    expect(again.status).toBe(409)
    expect((await post('/api/providers/nope/key', { key: 'x' }, cookie, { method: 'PUT' })).status).toBe(404)
  } finally {
    if (saved !== undefined) process.env.DEEPSEEK_API_KEY = saved
  }
})

test('enabled and default models are written to pi settings', async () => {
  const cookie = await pair()
  let payload = await getJson('/api/models', cookie)
  expect(payload.allEnabled).toBe(true)
  expect(payload.models.every((model: { enabled: boolean }) => model.enabled)).toBe(true)

  const unknown = await post('/api/models/enabled', { ids: ['nope/none'] }, cookie, { method: 'PUT' })
  expect(unknown.status).toBe(400)
  const empty = await post('/api/models/enabled', { ids: [] }, cookie, { method: 'PUT' })
  expect(empty.status).toBe(400)

  const enabled = await post('/api/models/enabled', { ids: [MODEL] }, cookie, { method: 'PUT' })
  expect(enabled.status).toBe(200)
  payload = await readJson(enabled)
  expect(payload.allEnabled).toBe(false)
  expect(payload.models.find((model: { id: string }) => model.id === MODEL).enabled).toBe(true)

  const settingsPath = join(dir, 'pi-agent', 'settings.json')
  expect(JSON.parse(await Bun.file(settingsPath).text()).enabledModels).toEqual([MODEL])

  const chosen = await post('/api/models/default', { id: MODEL }, cookie, { method: 'PUT' })
  expect((await readJson(chosen)).defaultModel).toBe(MODEL)
  const written = JSON.parse(await Bun.file(settingsPath).text())
  expect(written.defaultProvider).toBe('faux')
  expect(written.defaultModel).toBe('faux-1')

  const reset = await post('/api/models/enabled', { ids: null }, cookie, { method: 'PUT' })
  expect((await readJson(reset)).allEnabled).toBe(true)
})

test('images attached to a message reach the model and are served back', async () => {
  // 1x1 transparent PNG.
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
  let sawImage = false
  faux.setResponses([
    (context) => {
      const last = context.messages.at(-1)
      sawImage =
        last?.role === 'user' &&
        Array.isArray(last.content) &&
        last.content.some((part) => part.type === 'image' && part.data === png)
      return fauxAssistantMessage('A single pixel.')
    },
  ])
  const cookie = await pair()
  const sessionId = await newSession(cookie)

  const bad = await post(
    `/api/sessions/${sessionId}/messages`,
    { content: 'x', model: MODEL, images: [{ mimeType: 'text/html', data: png }] },
    cookie,
  )
  expect(bad.status).toBe(400)
  const broken = await post(
    `/api/sessions/${sessionId}/messages`,
    { content: 'x', model: MODEL, images: [{ mimeType: 'image/png', data: 'not base64!' }] },
    cookie,
  )
  expect(broken.status).toBe(400)

  // An image alone is a valid message.
  const sent = await post(
    `/api/sessions/${sessionId}/messages`,
    { content: '', model: MODEL, images: [{ mimeType: 'image/png', data: png, name: '../../dot.png' }] },
    cookie,
  )
  expect(sent.status).toBe(202)
  const { userMessage, session } = await readJson(sent)
  expect(session.title).toBe('Image')
  expect(userMessage.attachments).toHaveLength(1)
  await waitForSession(sessionId, cookie, (item) => item.status === 'settled')
  expect(sawImage).toBe(true)

  const file = await desk.app.request(
    `/api/attachments/${userMessage.attachments[0].id}`,
    { headers: { cookie } },
    from(LOCAL),
  )
  expect(file.status).toBe(200)
  expect(file.headers.get('content-type')).toBe('image/png')
  expect(Buffer.from(await file.arrayBuffer()).toString('base64')).toBe(png)
  expect((await desk.app.request('/api/attachments/../app.ts', { headers: { cookie } }, from(LOCAL))).status).toBe(404)
  expect((await desk.app.request(`/api/attachments/${userMessage.attachments[0].id}`, {}, from(LOCAL))).status).toBe(
    401,
  )

  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  expect(messages[0].attachments[0]).toMatchObject({ mimeType: 'image/png', name: 'dot.png', size: 68 })
  expect(messages.at(-1).content).toBe('A single pixel.')
})

test('slash commands list project prompts and skills, and a template expands when sent', async () => {
  mkdirSync(join(workspace, '.pi', 'prompts'), { recursive: true })
  writeFileSync(
    join(workspace, '.pi', 'prompts', 'explain.md'),
    '---\ndescription: Explain a file\nargument-hint: <file>\n---\nExplain $1 in one line.\n',
  )
  mkdirSync(join(workspace, '.pi', 'skills', 'tidy'), { recursive: true })
  writeFileSync(
    join(workspace, '.pi', 'skills', 'tidy', 'SKILL.md'),
    '---\nname: tidy\ndescription: Tidy up the code.\n---\nKeep it tidy.\n',
  )
  const cookie = await pair()
  const { projects } = await getJson('/api/projects', cookie)
  const { commands } = await getJson(`/api/projects/${projects[0].id}/commands`, cookie)
  expect(commands).toContainEqual({
    kind: 'prompt',
    name: 'explain',
    description: 'Explain a file',
    argumentHint: '<file>',
    scope: 'project',
  })
  expect(commands).toContainEqual(
    expect.objectContaining({ kind: 'skill', name: 'skill:tidy', description: 'Tidy up the code.' }),
  )

  let seen = ''
  faux.setResponses([
    (context) => {
      const last = context.messages.at(-1)
      if (last?.role === 'user') {
        seen =
          typeof last.content === 'string'
            ? last.content
            : last.content.map((part) => ('text' in part ? part.text : '')).join('')
      }
      return fauxAssistantMessage('Done.')
    },
  ])
  const sessionId = await newSession(cookie)
  await post(`/api/sessions/${sessionId}/messages`, { content: '/explain notes.txt', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  expect(seen).toContain('Explain notes.txt in one line.')
})

test('compacting needs a started chat, and a failure lands in the transcript', async () => {
  faux.setResponses([fauxAssistantMessage('Hi.')])
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  const early = await post(`/api/sessions/${sessionId}/compact`, { model: MODEL }, cookie)
  expect(early.status).toBe(400)

  await post(`/api/sessions/${sessionId}/messages`, { content: 'Hello', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  const usage = await getJson(`/api/sessions/${sessionId}/context`, cookie)
  expect(usage.usage?.contextWindow).toBeGreaterThan(0)

  const compact = await post(`/api/sessions/${sessionId}/compact`, { model: MODEL }, cookie)
  expect(compact.status).toBe(202)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  const note = await waitForMessage(sessionId, cookie, (message) => /compact/i.test(message.content))
  expect(note.role).toBe('assistant')
})

test('auto approval mode runs safe workspace edits and commands directly while gating risky actions', async () => {
  const cookie = await pair()
  const sessionId = await newSession(cookie)

  const patched = await post(`/api/sessions/${sessionId}`, { approvalMode: 'auto' }, cookie, { method: 'PATCH' })
  expect(patched.status).toBe(200)
  expect((await readJson(patched)).session.approvalMode).toBe('auto')

  faux.setResponses([
    fauxAssistantMessage(
      [
        fauxToolCall('write', { path: 'safe-output.txt', content: 'written without asking\n' }),
        fauxToolCall('bash', { command: 'ls safe-output.txt' }),
      ],
      { stopReason: 'toolUse' },
    ),
    fauxAssistantMessage([fauxToolCall('bash', { command: 'rm -rf safe-output.txt' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Cleaned up.'),
  ])

  await post(`/api/sessions/${sessionId}/messages`, { content: 'Write and check', model: MODEL }, cookie)
  const pending = await waitForMessage(
    sessionId,
    cookie,
    (message) => message.role === 'tool' && message.toolName === 'bash' && message.toolStatus === 'pending',
  )
  expect(readFileSync(join(workspace, 'safe-output.txt'), 'utf8')).toBe('written without asking\n')
  expect((pending.toolInput as { command?: string })?.command).toContain('rm -rf')

  // Switching the chat to `full` releases the waiting approval right away.
  const elevated = await post(`/api/sessions/${sessionId}`, { approvalMode: 'full' }, cookie, { method: 'PATCH' })
  expect(elevated.status).toBe(200)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  expect(existsSync(join(workspace, 'safe-output.txt'))).toBe(false)
})

test('full access still keeps background wake turns strictly read-only', async () => {
  const cookie = await pair()
  const { projects } = await getJson('/api/projects', cookie)
  const created = await post(
    '/api/sessions',
    { projectId: projects[0].id, title: 'Full chat', approvalMode: 'full' },
    cookie,
  )
  expect(created.status).toBe(201)
  const sessionId = (await readJson(created)).session.id as string

  // Set the session model with a quick user turn where `write` runs without approval.
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('write', { path: 'from-user.txt', content: 'ok' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Wrote file.'),
    fauxAssistantMessage([fauxToolCall('decide', { notify: true, reason: 'Check broke' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage([fauxToolCall('bash', { command: 'touch from-wake.txt' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage([fauxToolCall('send_message', { text: 'Blocked in wake as expected.', last: true })], {
      stopReason: 'toolUse',
    }),
  ])

  await post(`/api/sessions/${sessionId}/messages`, { content: 'Create file', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  expect(existsSync(join(workspace, 'from-user.txt'))).toBe(true)

  const woke = await post(`/api/sessions/${sessionId}/wake`, { summary: 'Nightly event' }, cookie)
  expect(woke.status).toBe(202)
  await desk.waker.idle()

  expect(existsSync(join(workspace, 'from-wake.txt'))).toBe(false)
  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const deniedWakeTool = messages.find(
    (message: MessageDTO) => message.role === 'tool' && message.toolName === 'bash' && message.wake !== undefined,
  )
  expect(deniedWakeTool?.toolStatus).toBe('denied')
})

/** A stdio MCP server: `lookup` is marked read-only, `delete_note` writes `deleted-<id>` into the workspace. */
const NOTES_SERVER = join(import.meta.dir, 'fixtures', 'mcp-notes-server.ts')

/** Adds the notes server to the user-level mcp.json of the desk's pi folder. */
function addNotesServer(exposure?: 'direct' | 'codemode') {
  const agentDir = join(dir, 'pi-agent')
  mkdirSync(agentDir, { recursive: true })
  const notes = { command: process.execPath, args: [NOTES_SERVER], env: { NOTES_DIR: workspace }, exposure }
  writeFileSync(join(agentDir, 'mcp.json'), JSON.stringify({ mcpServers: { notes } }))
}

test('MCP servers in mcp.json reach the agent; read-only tools run and the rest wait for approval', async () => {
  addNotesServer('direct')
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  // Even auto mode asks: it cannot tell whether an MCP call is safe.
  await post(`/api/sessions/${sessionId}`, { approvalMode: 'auto' }, cookie, { method: 'PATCH' })
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('mcp__notes__lookup', { id: 'a' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage([fauxToolCall('mcp__notes__delete_note', { id: 'a' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Deleted note a.'),
  ])
  await post(
    `/api/sessions/${sessionId}/messages`,
    { content: 'Look up note a, then delete it.', model: MODEL },
    cookie,
  )

  const pending = await waitForMessage(sessionId, cookie, (message) => message.toolStatus === 'pending')
  expect(pending.toolName).toBe('mcp__notes__delete_note')
  expect(pending.toolInput).toEqual({ id: 'a' })
  expect(existsSync(join(workspace, 'deleted-a'))).toBe(false)
  const { messages: before } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const lookup = before.find((message: MessageDTO) => message.toolName === 'mcp__notes__lookup')
  expect(lookup.toolStatus).toBe('done')
  expect(lookup.content).toContain('note a')

  await post(`/api/tool-calls/${pending.id}/decision`, { decision: 'approve' }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  expect(existsSync(join(workspace, 'deleted-a'))).toBe(true)
  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  expect(messages.find((message: MessageDTO) => message.id === pending.id).toolStatus).toBe('done')
  expect(messages.at(-1).content).toBe('Deleted note a.')
})

test('a codemode script asks before each MCP call it makes that may write', async () => {
  addNotesServer() // The default exposure: the tools are only reachable from codemode scripts.
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  const code =
    "const found = await tools.mcp__notes__lookup({ id: 'c' })\nawait tools.mcp__notes__delete_note({ id: 'c' })\nreturn found"
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('codemode', { code })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Deleted note c.'),
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Delete note c.', model: MODEL }, cookie)

  const pending = await waitForMessage(sessionId, cookie, (message) => message.toolStatus === 'pending')
  expect(pending.toolName).toBe('mcp__notes__delete_note')
  expect(existsSync(join(workspace, 'deleted-c'))).toBe(false)

  await post(`/api/tool-calls/${pending.id}/decision`, { decision: 'approve' }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')
  expect(existsSync(join(workspace, 'deleted-c'))).toBe(true)
  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const script = messages.find((message: MessageDTO) => message.toolName === 'codemode')
  expect(script.toolStatus).toBe('done')
  expect(script.content).toContain('note c')
})

test('a wake turn cannot run an MCP tool that may write, even with full access', async () => {
  addNotesServer('direct')
  const cookie = await pair()
  const { projects } = await getJson('/api/projects', cookie)
  const created = await post('/api/sessions', { projectId: projects[0].id, approvalMode: 'full' }, cookie)
  const sessionId = (await readJson(created)).session.id as string
  faux.setResponses([
    fauxAssistantMessage('Watching the notes.'),
    fauxAssistantMessage([fauxToolCall('decide', { notify: true, reason: 'Note b changed' })], {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage(
      [fauxToolCall('mcp__notes__lookup', { id: 'b' }), fauxToolCall('mcp__notes__delete_note', { id: 'b' })],
      { stopReason: 'toolUse' },
    ),
    fauxAssistantMessage([fauxToolCall('send_message', { text: 'Note b changed; I did not delete it.', last: true })], {
      stopReason: 'toolUse',
    }),
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Watch my notes.', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

  expect((await post(`/api/sessions/${sessionId}/wake`, { summary: 'Note b changed' }, cookie)).status).toBe(202)
  await desk.waker.idle()

  expect(existsSync(join(workspace, 'deleted-b'))).toBe(false)
  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const woke = messages.filter((message: MessageDTO) => message.role === 'tool' && message.wake !== undefined)
  expect(woke.find((message: MessageDTO) => message.toolName === 'mcp__notes__lookup')?.toolStatus).toBe('done')
  expect(woke.find((message: MessageDTO) => message.toolName === 'mcp__notes__delete_note')?.toolStatus).toBe('denied')
})

test('an MCP server added to mcp.json reaches an open chat on its next message', async () => {
  const cookie = await pair()
  const sessionId = await newSession(cookie)
  faux.setResponses([fauxAssistantMessage('Hello.')])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Hi', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

  addNotesServer('direct')
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('mcp__notes__lookup', { id: 'd' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Found note d.'),
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Look up note d.', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const lookup = messages.find((message: MessageDTO) => message.toolName === 'mcp__notes__lookup')
  expect(lookup.toolStatus).toBe('done')
  expect(lookup.content).toContain('note d')
  expect(messages.at(-1).content).toBe('Found note d.')
})

test('a chat on an SSH host gets no MCP servers from this machine', async () => {
  addNotesServer('direct')
  const cookie = await pair()
  const { sessionId } = await newRemoteSession(cookie)
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('mcp__notes__lookup', { id: 'e' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('There is no notes server here.'),
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'Look up note e.', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (session) => session.status === 'settled')

  const { messages } = await getJson(`/api/sessions/${sessionId}/messages`, cookie)
  const lookup = messages.find((message: MessageDTO) => message.toolName === 'mcp__notes__lookup')
  expect(lookup.toolStatus).toBe('error')
  expect(lookup.content).toContain('not found')
})

test('raising approval mode from another device requires an admin code, while lowering does not', async () => {
  const cookie = await pair('Phone')
  const sessionId = await newSession(cookie)
  const phone = { address: PHONE, method: 'PATCH' as const }

  // Raising ask -> full from a remote device requires terminal code confirmation.
  const denied = await post(`/api/sessions/${sessionId}`, { approvalMode: 'full' }, cookie, phone)
  expect(denied.status).toBe(403)
  const { challenge } = await readJson(denied)
  expect(adminCodes).toHaveLength(1)
  expect(adminCodes[0].operation).toContain('Full access')

  const approved = await post(`/api/sessions/${sessionId}`, { approvalMode: 'full' }, cookie, {
    ...phone,
    headers: {
      'x-agent-desk-admin-challenge': challenge.id,
      'x-agent-desk-admin-code': adminCodes[0].code,
    },
  })
  expect(approved.status).toBe(200)
  expect((await readJson(approved)).session.approvalMode).toBe('full')

  // Lowering full -> ask from the same remote device goes straight through without a code.
  const lowered = await post(`/api/sessions/${sessionId}`, { approvalMode: 'ask' }, cookie, phone)
  expect(lowered.status).toBe(200)
  expect((await readJson(lowered)).session.approvalMode).toBe('ask')
  expect(adminCodes).toHaveLength(1)
})

async function pair(label = 'Test browser') {
  const response = await post('/api/pair', { code: desk.getPairingCode(), label })
  expect(response.status).toBe(200)
  return cookieHeader(response)
}

async function newSession(cookie: string, title?: string): Promise<string> {
  const { projects } = await getJson('/api/projects', cookie)
  const created = await post('/api/sessions', { projectId: projects[0].id, title }, cookie)
  expect(created.status).toBe(201)
  return (await readJson(created)).session.id as string
}

/** Bun hands Hono its server as the env; `requestIP` is how the app sees the socket address. */
function from(address: string) {
  return { requestIP: () => ({ address }) }
}

async function post(
  path: string,
  body: unknown,
  cookie?: string,
  options: { address?: string; headers?: Record<string, string>; method?: string } = {},
) {
  const headers = new Headers({ 'content-type': 'application/json', ...options.headers })
  if (cookie) headers.set('cookie', cookie)
  return desk.app.request(
    path,
    { method: options.method ?? 'POST', headers, body: JSON.stringify(body) },
    from(options.address ?? LOCAL),
  )
}

async function getJson(path: string, cookie: string, address = LOCAL, headers: Record<string, string> = {}) {
  const response = await desk.app.request(path, { headers: { cookie, ...headers } }, from(address))
  expect(response.status).toBe(200)
  return readJson(response)
}

async function readEvents(path: string, cookie: string, until: (text: string) => boolean) {
  const controller = new AbortController()
  const response = await desk.app.request(path, { headers: { cookie }, signal: controller.signal }, from(LOCAL))
  const reader = response.body?.getReader()
  if (!reader) throw new Error('missing stream body')
  let text = ''
  const done = (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) return { text, ended: true }
      text += new TextDecoder().decode(value)
      if (until(text)) return { text, ended: false }
    }
  })()
  return {
    done,
    close: async () => {
      controller.abort()
      await reader.cancel().catch(() => {})
    },
  }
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
