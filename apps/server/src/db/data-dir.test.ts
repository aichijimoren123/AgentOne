import { Database } from 'bun:sqlite'
import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DB_FILE, defaultDataDir, MOVED_MARKER, migrateLegacyData } from './data-dir.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempRoot() {
  const root = mkdtempSync(join(tmpdir(), 'agentone-data-'))
  roots.push(root)
  return root
}

/** An old `<repo>/data` with a WAL database whose last write is still only in the WAL. */
function legacyFolder(root: string) {
  const legacy = join(root, 'repo', 'data')
  mkdirSync(join(legacy, 'attachments'), { recursive: true })
  mkdirSync(join(legacy, 'pi-sessions'), { recursive: true })
  writeFileSync(join(legacy, 'attachments', 'att_1.png'), 'png')
  writeFileSync(join(legacy, 'pi-sessions', 'old.jsonl'), '{}\n')
  writeFileSync(join(legacy, 'link.json'), '{"hub":"https://hub","terminalId":"t","token":"x"}\n')
  const db = new Database(join(legacy, DB_FILE), { create: true })
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA wal_autocheckpoint = 0;
    PRAGMA user_version = 2;
    CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, pi_session_file TEXT);
  `)
  db.query(`INSERT INTO sessions VALUES ('a', 'Old desk chat', ?)`).run(join(legacy, 'pi-sessions', 'old.jsonl'))
  db.query(`INSERT INTO sessions VALUES ('b', 'Pi CLI chat', '/home/me/.pi/agent/sessions/x.jsonl')`).run()
  return { legacy, db }
}

test('the data folder is ~/.agentone unless AGENT_DESK_DATA says otherwise', () => {
  expect(defaultDataDir({}, '/home/me')).toBe('/home/me/.agentone')
  expect(defaultDataDir({ AGENT_DESK_DATA: '  ' }, '/home/me')).toBe('/home/me/.agentone')
  expect(defaultDataDir({ AGENT_DESK_DATA: '~/desk' }, '/home/me')).toBe('/home/me/desk')
  expect(defaultDataDir({ AGENT_DESK_DATA: '/srv/desk' }, '/home/me')).toBe('/srv/desk')
})

test('the first start copies the old data folder, WAL included, and leaves the old one as a backup', () => {
  const root = tempRoot()
  const { legacy, db } = legacyFolder(root)
  const target = join(root, 'home', '.agentone')

  const result = migrateLegacyData(legacy, target)
  db.close()

  expect(result.kind).toBe('migrated')
  expect(statSync(target).mode & 0o777).toBe(0o700)
  const copy = new Database(join(target, DB_FILE), { readonly: true })
  expect((copy.query('PRAGMA user_version').get() as { user_version: number }).user_version).toBe(2)
  expect(copy.query('SELECT id, pi_session_file FROM sessions ORDER BY id').all()).toEqual([
    { id: 'a', pi_session_file: join(target, 'pi-sessions', 'old.jsonl') },
    { id: 'b', pi_session_file: '/home/me/.pi/agent/sessions/x.jsonl' },
  ])
  copy.close()
  expect(readFileSync(join(target, 'attachments', 'att_1.png'), 'utf8')).toBe('png')
  expect(existsSync(join(target, 'pi-sessions', 'old.jsonl'))).toBe(true)
  expect(statSync(join(target, 'link.json')).mode & 0o777).toBe(0o600)

  // The old folder is untouched apart from the marker.
  expect(existsSync(join(legacy, DB_FILE))).toBe(true)
  expect(existsSync(join(legacy, MOVED_MARKER))).toBe(true)
  expect(migrateLegacyData(legacy, target)).toEqual({ kind: 'none' })
})

test('when both folders already hold a database nothing is copied or overwritten', () => {
  const root = tempRoot()
  const { legacy, db } = legacyFolder(root)
  db.close()
  const target = join(root, 'home', '.agentone')
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, DB_FILE), 'existing')

  expect(migrateLegacyData(legacy, target)).toEqual({ kind: 'conflict', from: legacy })
  expect(readFileSync(join(target, DB_FILE), 'utf8')).toBe('existing')
  expect(existsSync(join(target, 'attachments'))).toBe(false)
  expect(existsSync(join(legacy, MOVED_MARKER))).toBe(false)
})

test('nothing to move when there is no old folder, or it is the data folder itself', () => {
  const root = tempRoot()
  const target = join(root, '.agentone')
  expect(migrateLegacyData(join(root, 'missing'), target)).toEqual({ kind: 'none' })
  expect(existsSync(target)).toBe(true)
  const { legacy, db } = legacyFolder(root)
  db.close()
  expect(migrateLegacyData(legacy, legacy)).toEqual({ kind: 'none' })
  expect(existsSync(join(legacy, MOVED_MARKER))).toBe(false)
})
