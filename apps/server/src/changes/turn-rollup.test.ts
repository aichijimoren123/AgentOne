import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { createAttachmentStore } from '../chat/attachments.ts'
import { ensurePiProjectSessionDir, syncSessionFromPiFile } from '../chat/pi-session-sync.ts'
import { createSession, createSessionWithFile, insertMessage } from '../chat/session-store.ts'
import { openDatabase } from '../db/database.ts'
import { listProjects } from '../projects/project-store.ts'
import { listTurnRollup, recordTurnRollup } from './turn-rollup.ts'

let dir: string
let db: ReturnType<typeof openDatabase>

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'desk-turn-rollup-'))
  db = openDatabase(dir, dir)
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('the rollup stores the paths a turn wrote and reads them back without the message bodies', () => {
  const sessionId = createSession(db, listProjects(db)[0]!.id, 'Edits').id
  const asked = insertMessage(db, { sessionId, role: 'user', content: 'Edit the   notes\nplease', status: 'complete' })
  insertMessage(db, {
    sessionId,
    role: 'tool',
    toolName: 'edit',
    toolInput: { path: 'notes.txt', content: 'x'.repeat(5_000) },
    toolStatus: 'done',
    status: 'complete',
  })
  insertMessage(db, {
    sessionId,
    role: 'tool',
    toolName: 'write',
    toolInput: { path: join(dir, 'notes.txt') },
    toolStatus: 'done',
    status: 'complete',
  })
  insertMessage(db, {
    sessionId,
    role: 'tool',
    toolName: 'write',
    toolInput: { path: '/tmp/elsewhere.md' },
    toolStatus: 'done',
    status: 'complete',
  })
  insertMessage(db, {
    sessionId,
    role: 'tool',
    toolName: 'edit',
    toolInput: { path: 'skipped.ts' },
    toolStatus: 'error',
    status: 'complete',
  })

  const written = recordTurnRollup(db, sessionId, dir)
  expect(written).toEqual([
    {
      id: asked.id,
      prompt: 'Edit the notes please',
      createdAt: asked.createdAt,
      files: [{ path: 'notes.txt' }, { path: '/tmp/elsewhere.md' }],
    },
  ])

  db.query('DELETE FROM messages WHERE session_id = ?').run(sessionId)
  expect(listTurnRollup(db, sessionId, dir)).toEqual(written)
  expect(JSON.stringify(listTurnRollup(db, sessionId, dir))).not.toContain('x'.repeat(100))
})

test('syncing a pi session records files the CLI wrote', () => {
  const workspace = join(dir, 'workspace')
  const agentDir = join(dir, 'pi-agent')
  mkdirSync(workspace)
  const sharedDir = ensurePiProjectSessionDir(workspace, agentDir)
  const cli = SessionManager.create(workspace, sharedDir)
  cli.appendMessage({ role: 'user', content: 'Touch the notes', timestamp: 1_700_000_001_000 })
  cli.appendMessage(
    fauxAssistantMessage([fauxToolCall('edit', { path: 'notes.txt' }, { id: 'call_edit' })], {
      stopReason: 'toolUse',
      timestamp: 1_700_000_002_000,
    }),
  )
  cli.appendMessage({
    role: 'toolResult',
    toolCallId: 'call_edit',
    toolName: 'edit',
    content: [{ type: 'text', text: 'ok' }],
    isError: false,
    timestamp: 1_700_000_003_000,
  })
  const file = cli.getSessionFile()
  if (!file) throw new Error('pi session file was not created')
  const session = createSessionWithFile(db, {
    projectId: listProjects(db)[0]!.id,
    title: 'CLI',
    piSessionFile: file,
    createdAt: 1,
    updatedAt: 1,
  })
  syncSessionFromPiFile(
    { db, agentDir, attachments: createAttachmentStore(dir), expandHome: (path) => path },
    session.id,
  )
  expect(listTurnRollup(db, session.id, workspace).map((turn) => turn.files.map((item) => item.path))).toEqual([
    ['notes.txt'],
  ])
})
