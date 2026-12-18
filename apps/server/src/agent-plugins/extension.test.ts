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
import type { McpServerDTO, MessageDTO, SkillDTO } from '../types.ts'
import { MCP_SCHEMA_1_1, PLUGIN_SCHEMA_1_1 } from './spec.ts'

const MODEL = 'faux/faux-1'
const LOCAL = '127.0.0.1'
const NOTES_SERVER = join(import.meta.dir, '..', 'fixtures', 'mcp-notes-server.ts')
const preloadAgentDir = process.env.PI_CODING_AGENT_DIR
const preloadPluginsDir = process.env.AGENT_PLUGINS_DIR

let dir: string
let workspace: string
let faux: FauxProviderHandle
let runtime: ModelRuntime
let desk: ReturnType<typeof createApp>

beforeEach(async () => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'ap-ext-')))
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

function writeNotesPlugin(name = 'notes-plug', opts: { skill?: boolean; mcp?: boolean } = {}) {
  const root = join(dir, 'plugins', name)
  mkdirSync(join(root, 'bin'), { recursive: true })
  writeFileSync(
    join(root, 'plugin.json'),
    JSON.stringify({ $schema: PLUGIN_SCHEMA_1_1, name, displayName: 'Notes Plugin' }),
  )
  if (opts.skill !== false) {
    mkdirSync(join(root, 'skills', 'jot'), { recursive: true })
    writeFileSync(
      join(root, 'skills', 'jot', 'SKILL.md'),
      '---\nname: jot\ndescription: Jot a note.\n---\n\n# Jot\n\nUse notes.\n',
    )
  }
  if (opts.mcp !== false) {
    const runner = join(root, 'bin', 'run-notes')
    writeFileSync(runner, `#!/bin/sh\nexec ${JSON.stringify(process.execPath)} ${JSON.stringify(NOTES_SERVER)} "$@"\n`)
    chmodSync(runner, 0o755)
    writeFileSync(
      join(root, 'mcp.json'),
      JSON.stringify({
        $schema: MCP_SCHEMA_1_1,
        mcpServers: {
          notes: {
            type: 'stdio',
            command: './bin/run-notes',
            env: { NOTES_DIR: workspace },
          },
        },
      }),
    )
  }
  return root
}

function registerPlugin(name: string, root: string, enabled = true) {
  writeFileSync(
    join(dir, 'pi-agent', 'agent-plugins.json'),
    JSON.stringify({ version: 1, plugins: { [name]: { path: root, enabled } } }, null, 2),
  )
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

async function waitForMessage(sessionId: string, cookie: string, predicate: (m: MessageDTO) => boolean) {
  for (let i = 0; i < 150; i++) {
    const { messages } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] }
    const hit = messages.find(predicate)
    if (hit) return hit
    await new Promise((r) => setTimeout(r, 30))
  }
  throw new Error('timed out waiting for message')
}

test('enabled Agent Plugin registers MCP server (with PLUGIN_DATA created) and exposes skills', async () => {
  const root = writeNotesPlugin()
  registerPlugin('notes-plug', root, true)
  const cookie = await pair()
  const { projectId, sessionId } = await createChat(cookie)

  // / menu commands include plugin skill
  const { commands } = await getJson(`/api/projects/${projectId}/commands`, cookie)
  expect(commands.map((c: any) => c.name)).toContain('skill:jot')

  // Skills tab shows plugin skill and can toggle it in agent-plugins.json
  const { skills } = (await getJson(`/api/plugins/skills?projectId=${projectId}`, cookie)) as { skills: SkillDTO[] }
  const jot = skills.find((s) => s.name === 'jot')!
  expect(jot.origin).toBe('plugin')
  expect(jot.source).toBe('notes-plug')
  expect(jot.enabled).toBe(true)

  const toggled = await post('/api/plugins/skills', { projectId, path: jot.path, enabled: false }, cookie, 'PATCH')
  expect(toggled.status).toBe(200)
  expect(
    JSON.parse(readFileSync(join(dir, 'pi-agent', 'agent-plugins.json'), 'utf8')).plugins['notes-plug'].disabledSkills,
  ).toEqual(['jot'])
  const { commands: afterDisable } = await getJson(`/api/projects/${projectId}/commands`, cookie)
  expect(afterDisable.map((c: any) => c.name)).not.toContain('skill:jot')

  // MCP tab shows plugin server read-only with connected state and tools
  const { servers } = (await getJson(`/api/plugins/mcp?projectId=${projectId}`, cookie)) as { servers: McpServerDTO[] }
  const plugSrv = servers.find((s) => s.name === 'notes-plug-notes')!
  expect(plugSrv.pluginName).toBe('notes-plug')
  expect(plugSrv.state).toBe('connected')
  expect(plugSrv.tools.map((t) => t.name).sort()).toEqual(['delete_note', 'lookup'])
  expect(existsSync(join(dir, 'plugin-data', 'notes-plug'))).toBe(true)

  // Live session can call plugin's read-only MCP tool via codemode without approval
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall('codemode', { code: 'return await tools.mcp__notes_plug_notes__lookup({ id: "alpha" })' })],
      { stopReason: 'toolUse' },
    ),
    fauxAssistantMessage('Looked up alpha.'),
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'look up alpha', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')

  const { messages } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] }
  const script = messages.find((m) => m.toolName === 'codemode')
  expect(script?.toolStatus).toBe('done')
  expect(script?.content).toContain('note alpha')

  // Disabling the plugin triggers session reload on the next message
  registerPlugin('notes-plug', root, false)
  faux.setResponses([fauxAssistantMessage('Reloaded without plugin.')])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'check again', model: MODEL }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  const { commands: afterPluginOff } = await getJson(`/api/projects/${projectId}/commands`, cookie)
  expect(afterPluginOff.map((c: any) => c.name)).not.toContain('skill:jot')
}, 30_000)

test('plugin write MCP tool asks for approval in auto mode and is blocked in wake mode', async () => {
  const root = writeNotesPlugin('notes-gate', { skill: false })
  registerPlugin('notes-gate', root, true)
  const cookie = await pair()
  const { sessionId } = await createChat(cookie, 'auto')

  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall('codemode', { code: 'return await tools.mcp__notes_gate_notes__delete_note({ id: "a" })' })],
      { stopReason: 'toolUse' },
    ),
    fauxAssistantMessage('Could not delete.'),
  ])
  await post(`/api/sessions/${sessionId}/messages`, { content: 'delete a', model: MODEL }, cookie)

  const pending = await waitForMessage(sessionId, cookie, (m) => m.toolStatus === 'pending')
  expect(pending.toolName).toBe('mcp__notes_gate_notes__delete_note')
  expect(existsSync(join(workspace, 'deleted-a'))).toBe(false)

  await post(`/api/tool-calls/${pending.id}/decision`, { decision: 'deny' }, cookie)
  await waitForSession(sessionId, cookie, (s) => s.status === 'settled')
  expect(existsSync(join(workspace, 'deleted-a'))).toBe(false)

  // Wake turn with full access still blocks plugin write MCP tool
  await post(`/api/sessions/${sessionId}`, { approvalMode: 'full' }, cookie, 'PATCH')
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall('codemode', { code: 'return await tools.mcp__notes_gate_notes__delete_note({ id: "b" })' })],
      { stopReason: 'toolUse' },
    ),
    fauxAssistantMessage('Blocked in wake.'),
  ])
  const outcome = await desk.agent.runWake(sessionId, {
    batchId: 'b-1',
    content: 'try deleting',
    modelId: MODEL,
  })
  expect(outcome.status).toBe('completed')
  expect(existsSync(join(workspace, 'deleted-b'))).toBe(false)
  const { messages } = (await getJson(`/api/sessions/${sessionId}/messages`, cookie)) as { messages: MessageDTO[] }
  expect(messages.some((m) => m.toolName === 'mcp__notes_gate_notes__delete_note' && m.toolStatus === 'denied')).toBe(
    true,
  )
}, 30_000)
