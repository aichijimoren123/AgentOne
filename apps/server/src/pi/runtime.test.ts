import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createApp } from '../app.ts'
import { createPiTransport, extensionPath, piCliPath } from './transport.ts'

const dirs: string[] = []

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

test('unauthenticated abort and decision are rejected', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-desk-auth-'))
  dirs.push(dir)
  const desk = createApp({ dataDir: dir, mockDelayMs: 0, onPairingCode() {} })
  const abort = await desk.app.request('/api/sessions/sess_pairing/abort', { method: 'POST' })
  const decision = await desk.app.request('/api/tool-calls/msg_pairing_tool/decision', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ decision: 'approve' }),
  })
  expect(abort.status).toBe(401)
  expect(decision.status).toBe(401)
  desk.close()
})

test('fake Pi denies bash unless this invocation is approved', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-desk-pi-'))
  dirs.push(dir)
  const workspace = mkdtempSync(join(tmpdir(), 'agent-desk-ws-'))
  dirs.push(workspace)
  const desk = createApp({
    dataDir: dir,
    engine: 'pi',
    piCliPath: join(import.meta.dir, '../../pi/fake-pi.mjs'),
    onPairingCode() {},
  })
  const cookie = await pair(desk)
  const project = await post(desk, '/api/projects', { name: 'Box', workspacePath: workspace }, cookie)
  const projectId = ((await project.json()) as { project: { id: string } }).project.id
  const created = await post(desk, '/api/sessions', { projectId }, cookie)
  const sessionId = ((await created.json()) as { session: { id: string } }).session.id
  const sent = await post(desk, `/api/sessions/${sessionId}/messages`, { content: 'look', model: 'desk-mock' }, cookie)
  expect(sent.status).toBe(202)
  const pending = await waitFor(desk, sessionId, cookie, (message) => message.toolPhase === 'awaiting_approval')
  expect(JSON.stringify(pending.toolInput)).toContain('echo hi')
  expect(pending.toolPhase).toBe('awaiting_approval')

  const denied = await post(desk, `/api/tool-calls/${pending.id}/decision`, { decision: 'deny' }, cookie)
  expect(denied.status).toBe(200)
  const afterDeny = await waitFor(desk, sessionId, cookie, (message) => message.id === pending.id && message.toolStatus === 'denied')
  expect(afterDeny.content).not.toContain('EXECUTED')
  await waitForSession(desk, sessionId, cookie)

  const again = await post(desk, `/api/sessions/${sessionId}/messages`, { content: 'look again', model: 'desk-mock' }, cookie)
  expect(again.status).toBe(202)
  const next = await waitFor(
    desk,
    sessionId,
    cookie,
    (message) => message.toolPhase === 'awaiting_approval' && message.id !== pending.id,
  )
  const approved = await post(desk, `/api/tool-calls/${next.id}/decision`, { decision: 'approve' }, cookie)
  expect(approved.status).toBe(200)
  const done = await waitFor(desk, sessionId, cookie, (message) => message.content.includes('EXECUTED'))
  expect(done.toolStatus).toBe('approved')
  desk.close()
})

test('abort cancels a pending Pi approval without executing it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-desk-abort-'))
  dirs.push(dir)
  const workspace = mkdtempSync(join(tmpdir(), 'agent-desk-ws-'))
  dirs.push(workspace)
  const desk = createApp({
    dataDir: dir,
    engine: 'pi',
    piCliPath: join(import.meta.dir, '../../pi/fake-pi.mjs'),
    onPairingCode() {},
  })
  const cookie = await pair(desk)
  const project = await post(desk, '/api/projects', { name: 'Box', workspacePath: workspace }, cookie)
  const projectId = ((await project.json()) as { project: { id: string } }).project.id
  const created = await post(desk, '/api/sessions', { projectId }, cookie)
  const sessionId = ((await created.json()) as { session: { id: string } }).session.id
  await post(desk, `/api/sessions/${sessionId}/messages`, { content: 'look', model: 'desk-mock' }, cookie)
  await waitFor(desk, sessionId, cookie, (message) => message.toolPhase === 'awaiting_approval')
  const aborted = await desk.app.request(`/api/sessions/${sessionId}/abort`, { method: 'POST', headers: { cookie } })
  expect(aborted.status).toBe(200)
  const transcript = await getMessages(desk, sessionId, cookie)
  expect(transcript.messages.some((message) => message.content.includes('EXECUTED'))).toBe(false)
  expect(transcript.session.status).toBe('settled')
  desk.close()
})

test('a restart marks a working Pi session interrupted and does not replay it', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-desk-restart-'))
  dirs.push(dir)
  const first = createApp({ dataDir: dir, engine: 'pi', piCliPath: join(import.meta.dir, '../../pi/fake-pi.mjs'), onPairingCode() {} })
  first.db.query(
    `INSERT INTO projects (id, name, slug, workspace_path, created_at) VALUES ('p', 'P', 'p', '/tmp', 1)`,
  ).run()
  first.db.query(
    `INSERT INTO sessions (id, project_id, title, status, engine, interrupted, created_at, updated_at)
     VALUES ('s', 'p', 't', 'working', 'pi', 0, 1, 1)`,
  ).run()
  first.db.query(
    `INSERT INTO messages (id, session_id, role, content, tool_name, tool_status, tool_phase, status, created_at)
     VALUES ('m', 's', 'tool', '', 'bash', 'pending', 'awaiting_approval', 'pending', 1)`,
  ).run()
  first.close()
  const second = createApp({ dataDir: dir, engine: 'pi', piCliPath: join(import.meta.dir, '../../pi/fake-pi.mjs'), onPairingCode() {} })
  const session = second.db.query(`SELECT status, interrupted FROM sessions WHERE id = 's'`).get() as {
    status: string
    interrupted: number
  }
  const tool = second.db.query(`SELECT tool_status, content FROM messages WHERE id = 'm'`).get() as {
    tool_status: string
    content: string
  }
  expect(session.status).toBe('settled')
  expect(session.interrupted).toBe(1)
  expect(tool.tool_status).toBe('denied')
  expect(tool.content).toContain('not run again')
  second.close()
})

test('installed Pi 1.5.1 answers get_state without a model call', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-desk-handshake-'))
  dirs.push(dir)
  const workspace = mkdtempSync(join(tmpdir(), 'agent-desk-hs-ws-'))
  dirs.push(workspace)
  const transport = createPiTransport({
    cwd: workspace,
    agentDir: join(dir, 'agent'),
    sessionDir: join(dir, 'sessions'),
    sessionId: 'handshake',
    cliPath: piCliPath(),
  })
  await transport.start()
  try {
    const commands = await transport.request<{ commands: { name: string }[] }>({ type: 'get_commands' })
    expect(commands.commands.some((command) => command.name === 'desk-gate')).toBe(true)
    const state = await transport.request<{ sessionId: string; isStreaming: boolean }>({ type: 'get_state' })
    expect(state.isStreaming).toBe(false)
    expect(extensionPath().endsWith('desk-approval.mjs')).toBe(true)
  } finally {
    await transport.stop()
  }
}, 20_000)

async function pair(desk: ReturnType<typeof createApp>) {
  const response = await desk.app.request('/api/pair', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ code: desk.getPairingCode(), label: 'pi-test' }),
  })
  expect(response.status).toBe(200)
  const raw = response.headers.getSetCookie?.()[0] ?? response.headers.get('set-cookie') ?? ''
  return raw.split(';')[0] ?? ''
}

async function post(desk: ReturnType<typeof createApp>, path: string, body: unknown, cookie: string) {
  return desk.app.request(path, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  })
}

async function getMessages(desk: ReturnType<typeof createApp>, sessionId: string, cookie: string) {
  const response = await desk.app.request(`/api/sessions/${sessionId}/messages`, { headers: { cookie } })
  return response.json() as Promise<{ session: { status: string }; messages: { id: string; content: string; toolPhase: string | null; toolStatus: string | null; toolInput: unknown }[] }>
}

async function waitForSession(desk: ReturnType<typeof createApp>, sessionId: string, cookie: string) {
  const started = Date.now()
  for (;;) {
    const payload = await getMessages(desk, sessionId, cookie)
    if (payload.session.status === 'settled') return
    if (Date.now() - started > 8_000) throw new Error('session did not settle')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

async function waitFor(
  desk: ReturnType<typeof createApp>,
  sessionId: string,
  cookie: string,
  predicate: (message: { id: string; content: string; toolPhase: string | null; toolStatus: string | null; toolInput: unknown }) => boolean,
) {
  const started = Date.now()
  for (;;) {
    const payload = await getMessages(desk, sessionId, cookie)
    const message = payload.messages.find(predicate)
    if (message) return message
    if (Date.now() - started > 8_000) throw new Error(`timed out waiting for a message in ${sessionId}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}
