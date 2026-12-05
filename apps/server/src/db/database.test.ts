import { afterEach, beforeEach, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listProjects } from '../projects/project-store.ts'
import { openDatabase, openHubDatabase } from './database.ts'

let dir: string

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-db-'))
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

test('a project that was on an SSH host keeps its chats but points at no folder on this machine', () => {
  // A database from before SSH projects were removed.
  const old = openDatabase(dir, '/work/app')
  old.exec(`ALTER TABLE projects ADD COLUMN host TEXT`)
  old
    .query(`INSERT INTO projects (id, name, slug, workspace_path, host, created_at) VALUES (?, ?, ?, ?, ?, ?)`)
    .run('proj_remote', 'Devbox app', 'devbox-app', '/srv/app', 'devbox', 1)
  old.close()

  const db = openDatabase(dir, '/work/app')
  const projects = listProjects(db)
  expect(projects.map((project) => [project.name, project.workspacePath])).toEqual([
    ['app', '/work/app'],
    ['Devbox app', 'ssh://devbox/srv/app'],
  ])
  const columns = db.query(`PRAGMA table_info(projects)`).all() as { name: string }[]
  expect(columns.some((column) => column.name === 'host')).toBe(false)
  db.close()
  expect(new Database(join(dir, 'agent-desk.sqlite')).query(`SELECT COUNT(*) AS n FROM projects`).get()).toEqual({
    n: 2,
  })
})

test('upgrading a pre-account hub DB adds account tables, terminal user_id, and push migration', () => {
  const legacyHub = new Database(join(dir, 'agent-desk-hub.sqlite'))
  legacyHub.exec(`
    PRAGMA foreign_keys = ON;
    CREATE TABLE devices (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      token_hash TEXT UNIQUE,
      pairing_code_hash TEXT,
      pairing_expires_at INTEGER,
      paired_at INTEGER,
      last_seen_at INTEGER,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE push_subscriptions (
      endpoint TEXT PRIMARY KEY,
      device_id TEXT NOT NULL REFERENCES devices(id) ON DELETE CASCADE,
      p256dh TEXT NOT NULL,
      auth TEXT NOT NULL,
      created_at INTEGER NOT NULL
    );
    CREATE TABLE terminals (
      id TEXT PRIMARY KEY,
      label TEXT NOT NULL,
      token_hash TEXT NOT NULL UNIQUE,
      platform TEXT NOT NULL DEFAULT '',
      version TEXT NOT NULL DEFAULT '',
      created_at INTEGER NOT NULL,
      last_seen_at INTEGER
    );
    INSERT INTO devices (id, label, token_hash, paired_at, created_at)
      VALUES ('dev_old', 'Old iPhone', 'hash_dev', 1, 1);
    INSERT INTO push_subscriptions (endpoint, device_id, p256dh, auth, created_at)
      VALUES ('https://push.example/1', 'dev_old', 'k', 'a', 1);
    INSERT INTO terminals (id, label, token_hash, platform, version, created_at, last_seen_at)
      VALUES ('term_mc1', 'ALBERTMO-MC1', 'hash_mc1', 'darwin-arm64', '0.9.0', 10, 20);
  `)
  legacyHub.close()

  const hubDb = openHubDatabase(dir)
  try {
    const tables = hubDb
      .query<{ name: string }, []>(`SELECT name FROM sqlite_master WHERE type = 'table'`)
      .all()
      .map((row) => row.name)
    expect(tables).toContain('users')
    expect(tables).toContain('auth_sessions')
    expect(tables).toContain('password_reset_codes')
    expect(tables).toContain('terminal_bind_codes')
    expect(tables).not.toContain('sessions')

    const terminalCols = hubDb
      .query<{ name: string }, []>(`PRAGMA table_info(terminals)`)
      .all()
      .map((c) => c.name)
    expect(terminalCols).toContain('user_id')
    expect(
      hubDb.query<{ label: string; user_id: string | null }, []>(`SELECT label, user_id FROM terminals`).get(),
    ).toEqual({
      label: 'ALBERTMO-MC1',
      user_id: null,
    })

    const pushCols = hubDb
      .query<{ name: string }, []>(`PRAGMA table_info(push_subscriptions)`)
      .all()
      .map((c) => c.name)
    expect(pushCols).toContain('session_id')
    expect(pushCols).not.toContain('device_id')
  } finally {
    hubDb.close()
  }
})
