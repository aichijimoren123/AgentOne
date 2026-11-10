import { expect, test } from 'bun:test'
import { approvalDecision, redactSecrets } from './gate.ts'
import { applyPiEntry } from './project.ts'
import { openDatabase } from '../db.ts'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

test('approval fails closed on deny, timeout, and mutated input', () => {
  const shown = '{"command":"echo hi"}'
  expect(approvalDecision(shown, shown, true).allow).toBe(true)
  expect(approvalDecision(shown, shown, false).allow).toBe(false)
  expect(approvalDecision(shown, '{"command":"rm -rf /"}', true).allow).toBe(false)
})

test('secret-shaped text is redacted before it is stored', () => {
  expect(redactSecrets('token=sk-ant-secretvalue')).toContain('[redacted]')
  expect(redactSecrets('token=sk-ant-secretvalue')).not.toContain('sk-ant-secretvalue')
})

test('the same Pi entry is projected once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agent-desk-project-'))
  const db = openDatabase(dir)
  db.query(
    `INSERT INTO projects (id, name, slug, workspace_path, created_at) VALUES ('p', 'P', 'p', '/tmp', 1)`,
  ).run()
  db.query(
    `INSERT INTO sessions (id, project_id, title, status, engine, interrupted, created_at, updated_at)
     VALUES ('s', 'p', 't', 'working', 'pi', 0, 1, 1)`,
  ).run()
  const entry = { id: 'ent_1', type: 'message', message: { role: 'assistant', content: 'hello' } }
  applyPiEntry(db, 's', entry)
  applyPiEntry(db, 's', entry)
  const count = db.query(`SELECT COUNT(*) AS n FROM messages WHERE session_id = 's'`).get() as { n: number }
  expect(count.n).toBe(1)
  db.close()
  rmSync(dir, { recursive: true, force: true })
})
