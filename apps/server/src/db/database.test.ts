import { afterEach, beforeEach, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listProjects } from '../projects/project-store.ts'
import { openDatabase } from './database.ts'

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
