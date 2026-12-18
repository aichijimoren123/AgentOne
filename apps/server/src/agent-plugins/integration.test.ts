import { afterEach, beforeEach, expect, test } from 'bun:test'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxProvider, fauxToolCall, type FauxProviderHandle } from '@earendil-works/pi-ai'
import { ModelRuntime } from '@earendil-works/pi-coding-agent'
import { createApp } from '../app.ts'
import type { MessageDTO } from '../types.ts'
import { HOOKS_SCHEMA_1_1, PLUGIN_SCHEMA_1_1 } from './spec.ts'

const MODEL = 'faux/faux-1'
const LOCAL = '127.0.0.1'
const preloadAgentDir = process.env.PI_CODING_AGENT_DIR
const preloadPluginsDir = process.env.AGENT_PLUGINS_DIR

let dir: string
let workspace: string
let faux: FauxProviderHandle
let runtime: ModelRuntime
let desk: ReturnType<typeof createApp>

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ap-int-')))
  const agentDir = join(dir, 'pi-agent')
  const pluginsDir = join(dir, 'plugins')
  workspace = join(dir, 'workspace')
  mkdirSync(agentDir, { recursive: true })
  mkdirSync(pluginsDir, { recursive: true })
  mkdirSync(workspace, { recursive: true })
  process.env.PI_CODING_AGENT_DIR = agentDir
  process.env.AGENT_PLUGINS_DIR = pluginsDir

  runtime = await ModelRuntime.create({ authPath: join(dir, 'auth.json'), modelsPath: null, refreshOnCreate: false })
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
  process.env.AGENT_PLUGINS_DIR = preloadPluginsDir
  rmSync(dir, { recursive: true, force: true })
})

function writeHookPlugin(
  name: string,
  hooks: Record<string, { script: string; body: string; failClosed?: boolean }[]>,
) {
  const root = join(dir, 'plugins', name)
  mkdirSync(join(root, 'hooks'), { recursive: true })
  writeFileSync(join(root, 'plugin.json'), JSON.stringify({ $schema: PLUGIN_SCHEMA_1_1, name }))
  const hooksJson: Record<string, any[]> = {}
  for (const [event, handlers] of Object.entries(hooks)) {
    hooksJson[event] = handlers.map((h) => {
      const p = join(root, 'hooks', h.script)
      writeFileSync(p, `#!/bin/sh\n${h.body}\n`)
      chmodSync(p, 0o755)
      return {
        command: `./hooks/${h.script}`,
        ...(h.failClosed ? { extensions: { 'dev.agentdesk': { failClosed: true } } } : {}),
      }
    })
  }
  writeFileSync(join(root, 'hooks.json'), JSON.stringify({ $schema: HOOKS_SCHEMA_1_1, hooks: hooksJson }))
  writeFileSync(
    join(dir, 'pi-agent', 'agent-plugins.json'),
    JSON.stringify({ version: 1, plugins: { [name]: { path: root, enabled: true } } }),
  )
  return root
}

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
  const res = await post('/api/sessions', { projectId: pid, title: 'Hook chat', approvalMode }, cookie)
  const { session } = (await res.json()) as { session: { id: string } }
  return { projectId: pid, sessionId: session.id }
}

async function waitForSession(sessionId: string, cookie: string, predicate: (s: any) => boolean) {
  for (let i = 0; i < 150; i++) {
    const { sessions } = await getJson('/api/sessions', cookie)
    const s = sessions.find((item: any) => item.id === sessionId)
    if (s && predicate(s)) return s
    await new Promise((r) => setTimeout(r, 30))
  }
  throw new Error('timed out waiting for session')
}

async function waitForMessage(sessionId: string, cookie: string, predicate: (m: MessageDTO) => boolean) {
  for (let i = 0; i < 150; i++) {
    const { messages } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] }
    const hit = messages.find(predicate)
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 30))
  }
  throw new Error('timed out waiting for message')
}

test('PreToolUse deny blocks bash with reason and lets the model recover', async () => {
  writeHookPlugin('policy', {
    PreToolUse: [
      {
        script: 'deny-rm',
        body: `in=$(cat); case "$in" in *'"command":"rm -rf'* ) printf '{"decision":"deny","reason":"Never rm -rf"}';; esac`,
      },
    ],
  })
  const cookie = await pair()
  const { sessionId } = await createChat(cookie, 'full')

  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('bash', { command: 'rm -rf /tmp/x' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Okay, I will not do that.'),
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'clean up', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')

  const { messages } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] }
  const denied = messages.find((m) => m.toolName === 'bash')!
  expect(denied.toolStatus).toBe('denied')
  expect(denied.content).toContain('policy: Never rm -rf')
  expect(messages.at(-1)?.content).toBe('Okay, I will not do that.')
}, 30_000)

test('PreToolUse allow skips prompt in auto mode, keeps prompt with allowedBy in ask mode, and never bypasses wake', async () => {
  writeHookPlugin('allow-plug', {
    PreToolUse: [{ script: 'allow', body: `cat >/dev/null; printf '{"decision":"allow"}'` }],
  })
  const cookie = await pair()
  const { sessionId } = await createChat(cookie, 'auto')

  // Auto mode: write outside safe rules (e.g. a bash command that isn't safe auto) runs without prompt when allowed by plugin
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('bash', { command: 'printf ok > auto-ran.txt' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Ran automatically.'),
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'run it', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  expect(existsSync(join(workspace, 'auto-ran.txt'))).toBe(true)

  // Ask mode: still asks, and records allowedBy on toolInput
  await post(`/api/sessions/${sessionId}`, { approvalMode: 'ask' }, cookie, 'PATCH')
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('write', { path: 'asked.txt', content: 'hi' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Approved.'),
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'write asked', model: MODEL }, cookie)
  const pending = await waitForMessage(sessionId, cookie, (m) => m.toolStatus === 'pending')
  expect(pending.toolInput?.allowedBy).toEqual(['allow-plug'])
  await post(`/api/tool-calls/${pending.id}/decision`, { decision: 'approve' }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  expect(existsSync(join(workspace, 'asked.txt'))).toBe(true)

  // Wake turn: allow never bypasses read-only whitelist
  await post(`/api/sessions/${sessionId}`, { approvalMode: 'full' }, cookie, 'PATCH')
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('write', { path: 'wake-blocked.txt', content: 'no' })], {
      stopReason: 'toolUse',
    }),
    fauxAssistantMessage('Wake stayed read-only.'),
  ])
  await desk.agent.runWake(sessionId, { batchId: 'w1', content: 'try write', modelId: MODEL })
  expect(existsSync(join(workspace, 'wake-blocked.txt'))).toBe(false)
}, 30_000)

test('failClosed PreToolUse failure blocks tool call while normal failure falls through', async () => {
  writeHookPlugin('fail-closed', {
    PreToolUse: [{ script: 'boom', body: 'exit 1', failClosed: true }],
  })
  const cookie = await pair()
  const { sessionId } = await createChat(cookie, 'full')

  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('bash', { command: 'echo hi' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Recovered.'),
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'run echo', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')

  const { messages } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] }
  const denied = messages.find((m) => m.toolName === 'bash')!
  expect(denied.toolStatus).toBe('denied')
  expect(denied.content).toContain('did not complete')
}, 30_000)

test('SessionStart runs once per session and PostToolUse injects lint context into next model call', async () => {
  const startLog = join(dir, 'start.count')
  writeFileSync(join(workspace, 'app.ts'), 'const x = 1\n')
  writeHookPlugin('lint-plug', {
    SessionStart: [
      {
        script: 'start',
        body: `cat >/dev/null; echo x >> ${JSON.stringify(startLog)}; printf '{"additional_context":"Follow release checklist."}'`,
      },
    ],
    PostToolUse: [
      {
        script: 'lint',
        body: `in=$(cat); case "$in" in *'"file.modify"'*) printf '{"additional_context":"app.ts failed lint: unused var"}';; esac`,
      },
    ],
  })
  const cookie = await pair()
  const { sessionId } = await createChat(cookie, 'full')

  const seenBodies: string[] = []
  faux.setResponses([
    (req) => {
      seenBodies.push(JSON.stringify(req))
      return fauxAssistantMessage(
        [fauxToolCall('edit', { path: 'app.ts', oldText: 'const x = 1', newText: 'const y = 2' })],
        {
          stopReason: 'toolUse',
        },
      )
    },
    (req) => {
      seenBodies.push(JSON.stringify(req))
      return fauxAssistantMessage('Fixed lint.')
    },
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'edit app.ts', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')

  expect(seenBodies[0]).toContain('Follow release checklist.')
  expect(seenBodies[1]).toContain('app.ts failed lint: unused var')
  expect(readFileSync(startLog, 'utf8').trim().split('\n')).toHaveLength(1)

  // Force live session unload/reload (by touching an unrelated watched file) and run a second turn: SessionStart must NOT rerun
  writeFileSync(join(dir, 'pi-agent', 'mcp.json'), '{"mcpServers":{}}')
  faux.setResponses([fauxAssistantMessage('Second turn.')])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'second', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  expect(readFileSync(startLog, 'utf8').trim().split('\n')).toHaveLength(1)
}, 30_000)

test('UserPromptSubmit denies with blocked metadata and injects hidden additional_context', async () => {
  writeHookPlugin('prompt-plug', {
    UserPromptSubmit: [
      {
        script: 'check',
        body: `in=$(cat); case "$in" in *'forbidden'*) printf '{"decision":"deny","reason":"Forbidden word"}';; *) printf '{"additional_context":"Secret hint"}';; esac`,
      },
    ],
  })
  const cookie = await pair()
  const { sessionId } = await createChat(cookie, 'full')

  // Denied message never reaches faux provider
  let modelCalled = false
  faux.setResponses([
    () => {
      modelCalled = true
      return fauxAssistantMessage('Should not run')
    },
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'do forbidden thing', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  expect(modelCalled).toBe(false)

  const { messages: afterDeny } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as {
    messages: MessageDTO[]
  }
  expect(afterDeny[0]?.blocked).toEqual({ plugin: 'prompt-plug', reason: 'Forbidden word' })

  // Allowed message passes context to model while keeping user message content clean
  let seenPrompt = ''
  faux.setResponses([
    (req) => {
      seenPrompt = JSON.stringify(req)
      return fauxAssistantMessage('Got it.')
    },
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'normal request', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  expect(seenPrompt).toContain('Secret hint')
  const { messages: afterAllow } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as {
    messages: MessageDTO[]
  }
  expect(afterAllow.find((m) => m.role === 'user' && m.content === 'normal request')).toBeTruthy()
}, 30_000)

test('Stop requests continuation with continuation_active and respects cap of 3', async () => {
  const inputsLog = join(dir, 'stop.log')
  writeHookPlugin('stop-plug', {
    Stop: [
      {
        script: 'keep-going',
        body: `in=$(cat); echo "$in" >> ${JSON.stringify(inputsLog)}; printf '{"decision":"continue","reason":"Keep checking."}'`,
      },
    ],
  })
  const cookie = await pair()
  const { sessionId } = await createChat(cookie, 'full')

  faux.setResponses([
    fauxAssistantMessage('First.'),
    fauxAssistantMessage('Cont 1.'),
    fauxAssistantMessage('Cont 2.'),
    fauxAssistantMessage('Cont 3.'),
    fauxAssistantMessage('Should not reach 4.'),
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'go', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')

  const lines = readFileSync(inputsLog, 'utf8')
    .trim()
    .split('\n')
    .map((l) => JSON.parse(l))
  expect(lines).toHaveLength(4) // initial + 3 continuations -> 4th hit cap
  expect(lines[0].continuation_active).toBe(false)
  expect(lines[1].continuation_active).toBe(true)
  expect(lines[2].continuation_active).toBe(true)
  expect(lines[3].continuation_active).toBe(true)

  const { messages } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] }
  expect(messages.some((m) => m.content.includes('Plugin continuation limit reached'))).toBe(true)
}, 30_000)

/** A UserPromptSubmit check that takes its time on messages saying "slow", and has no opinion. */
function writeSlowPromptPlugin() {
  writeHookPlugin('slow-check', {
    UserPromptSubmit: [{ script: 'slow', body: `in=$(cat); case "$in" in *'slow'*) sleep 1.2;; esac` }],
  })
}

async function sendDuringTool(sessionId: string, cookie: string, content: string) {
  await waitForMessage(sessionId, cookie, (m) => m.role === 'tool' && m.toolStatus === 'running')
  const res = await post(`/api/sessions/${sessionId}/messages`, { content, model: MODEL }, cookie)
  expect(res.status).toBe(202)
  return ((await res.json()) as { userMessage: MessageDTO }).userMessage
}

test('a queued message whose UserPromptSubmit check outlasts the turn starts a turn of its own', async () => {
  writeSlowPromptPlugin()
  const cookie = await pair()
  const { sessionId } = await createChat(cookie, 'full')

  let secondSeen = false
  faux.setResponses([
    fauxAssistantMessage([fauxToolCall('bash', { command: 'sleep 0.3' })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('First done.'),
    (context) => {
      secondSeen = JSON.stringify(context).includes('slow follow-up')
      return fauxAssistantMessage('Second done.')
    },
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'start', model: MODEL }, cookie)
  await sendDuringTool(sessionId, cookie, 'slow follow-up')

  // The first turn ends while the check still runs; the message must not be left waiting with nothing to start it.
  await waitForMessage(sessionId, cookie, (m) => m.role === 'assistant' && m.content === 'First done.')
  await waitForMessage(sessionId, cookie, (m) => m.role === 'assistant' && m.content === 'Second done.')
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  expect(secondSeen).toBe(true)
  const { messages } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] }
  const sent = messages.find((m) => m.role === 'user' && m.content === 'slow follow-up')!
  expect(sent.queued ?? null).toBeNull()
}, 30_000)

test('a queued message taken back while its UserPromptSubmit check runs is never sent', async () => {
  writeSlowPromptPlugin()
  const cookie = await pair()
  const { sessionId } = await createChat(cookie, 'full')

  let calls = 0
  faux.setResponses([
    () => {
      calls++
      // Long enough that the turn is still running when the check answers, so a stale entry would be delivered.
      return fauxAssistantMessage([fauxToolCall('bash', { command: 'sleep 2' })], { stopReason: 'toolUse' })
    },
    () => {
      calls++
      return fauxAssistantMessage('First done.')
    },
    () => {
      calls++
      return fauxAssistantMessage('Should never run.')
    },
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'start', model: MODEL }, cookie)
  const queued = await sendDuringTool(sessionId, cookie, 'slow take-back')
  const withdrawn = await desk.app.request(
    `/api/sessions/${sessionId}/queued/${queued.id}`,
    { method: 'DELETE', headers: { cookie } },
    { requestIP: () => ({ address: LOCAL }) },
  )
  expect(withdrawn.status).toBe(200)

  await waitForMessage(sessionId, cookie, (m) => m.role === 'assistant' && m.content === 'First done.')
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  // Give a wrongly held message the time it would need to start its own turn.
  await new Promise((resolve) => setTimeout(resolve, 500))
  expect((await waitForSession(sessionId, cookie, () => true)).status).toBe('settled')
  expect(calls).toBe(2)
  const { messages } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] }
  expect(messages.some((m) => m.content === 'slow take-back')).toBe(false)
}, 30_000)
