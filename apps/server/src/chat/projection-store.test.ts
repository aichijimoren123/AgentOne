import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai'
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { createSession, insertMessage, listMessages, updateToolMessage } from './session-store.ts'
import { listProjects } from '../projects/project-store.ts'
import { openDatabase } from '../db/database.ts'
import { sourceSnapshot } from './message-projection.ts'
import {
  bindRestoredDisplaySources,
  createDisplaySource,
  rebindDisplaySource,
  rebuildDisplaySource,
  recordDisplaySource,
  recoverDisplaySources,
} from './projection-store.ts'

let dir: string
let db: ReturnType<typeof openDatabase>
let sessionId: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'desk-projection-'))
  db = openDatabase(dir, dir)
  sessionId = createSession(db, listProjects(db)[0].id, 'test').id
})
afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

test('replace, rebind and retract persist; rebuilding is idempotent and preserves ordinary tool outcomes', () => {
  const message = fauxAssistantMessage([
    fauxText('duplicate'),
    fauxToolCall('send_message', { text: 'duplicate' }, { id: 'a' }),
    fauxToolCall('read', { path: 'x' }, { id: 'r' }),
  ])
  const partial = sourceSnapshot(message, new Set<string>(), ['send_message'], false)
  const source = createDisplaySource(db, sessionId, partial)
  const provisional = recordDisplaySource(db, source, partial)
  expect(provisional.messages.map((row) => row.content)).toEqual(['duplicate'])
  const completed = sourceSnapshot(message, new Set(['a', 'r']), ['send_message'], true)
  const final = recordDisplaySource(db, source, completed)
  expect(final.retractedIds).toEqual([provisional.messages[0].id])
  expect(final.messages.map((row) => row.role)).toEqual(['assistant', 'tool'])
  const toolId = final.messages[1].id
  updateToolMessage(db, toolId, 'done', 'read result')
  const bound = rebindDisplaySource(db, source, 'entry-1')
  expect(bound.messages.map((row) => row.id)).toEqual(final.messages.map((row) => row.id))
  expect(bound.messages.every((row) => row.projection?.sourceEntryId === 'entry-1')).toBe(true)
  expect(bound.messages[1].content).toBe('read result')
  expect(bound.messages[1].toolStatus).toBe('done')
  expect(rebuildDisplaySource(db, source)).toEqual(bound)
  expect(rebuildDisplaySource(db, source)).toEqual(bound)
  message.content = [fauxText('short')]
  const replaced = recordDisplaySource(db, source, sourceSnapshot(message, new Set(), ['send_message'], true))
  expect(replaced.messages.map((row) => row.content)).toEqual(['short'])
  expect(replaced.retractedIds).toHaveLength(2)
})

test('streaming rows recover as interrupted without exposing unfinished arguments', () => {
  const message = fauxAssistantMessage([
    fauxToolCall('send_message', { text: 'finished' }, { id: 'a' }),
    fauxToolCall('send_message', { text: 'unfinished' }, { id: 'b' }),
  ])
  const snapshot = sourceSnapshot(message, new Set(['a']), ['send_message'], false)
  const source = createDisplaySource(db, sessionId, snapshot)
  recordDisplaySource(db, source, snapshot)
  db.close()
  db = openDatabase(dir, dir)
  recoverDisplaySources(db)
  const before = listMessages(db, sessionId)
  expect(before.map((row) => row.content)).toEqual([
    'finished',
    '_Interrupted: the server stopped before this finished._',
  ])
  expect(before.every((row) => row.status === 'complete')).toBe(true)
  recoverDisplaySources(db)
  expect(listMessages(db, sessionId)).toEqual(before)
})

test('entry binding can recover after the SDK message_end-to-persistence crash window', () => {
  const message = fauxAssistantMessage('hello')
  const snapshot = sourceSnapshot(message, new Set(), ['send_message'], true)
  const source = createDisplaySource(db, sessionId, snapshot)
  recordDisplaySource(db, source, snapshot)
  const manager = SessionManager.inMemory(dir)
  const entryId = manager.appendMessage(message)
  const bindings = bindRestoredDisplaySources(db, sessionId, manager.getEntries())
  expect(bindings).toHaveLength(1)
  expect(bindings[0].messages[0].projection?.sourceEntryId).toBe(entryId)
  expect(listMessages(db, sessionId)[0].projection?.sourceEntryId).toBe(entryId)
  expect(bindRestoredDisplaySources(db, sessionId, manager.getEntries())).toEqual([])
  expect(listMessages(db, sessionId)).toHaveLength(1)
})

test('projection migration preserves pre-feature v2 messages, sessions and user_version', () => {
  const existing = insertMessage(db, { sessionId, role: 'assistant', content: 'old data', status: 'complete' })
  db.exec(
    'DROP INDEX IF EXISTS idx_messages_session_order; DROP INDEX idx_display_source_item; DROP TABLE display_sources;',
  )
  for (const column of ['display_order', 'item_order', 'source_id', 'source_entry_id', 'item_key'])
    db.exec(`ALTER TABLE messages DROP COLUMN ${column}`)
  db.close()
  db = openDatabase(dir, dir)
  expect(listMessages(db, sessionId)[0].id).toBe(existing.id)
  expect(listMessages(db, sessionId)[0].content).toBe('old data')
  expect(db.query('PRAGMA user_version').get()).toEqual({ user_version: 2 })
  const snapshot = sourceSnapshot(fauxAssistantMessage('new'), new Set(), ['send_message'], true)
  recordDisplaySource(db, createDisplaySource(db, sessionId, snapshot), snapshot)
  expect(listMessages(db, sessionId).map((row) => row.content)).toEqual(['old data', 'new'])
})
