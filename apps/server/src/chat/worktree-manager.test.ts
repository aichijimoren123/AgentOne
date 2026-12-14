import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeRepo, type TestRepo } from '../fixtures/git-repo.ts'
import { openTestDesk, type TestDesk } from '../fixtures/test-desk.ts'
import type { SessionDTO, WorktreeEntryDTO } from '../types.ts'

/**
 * Settings → Worktrees: what chats' worktrees take on disk, and freeing it. Releasing commits what is left
 * to the branch and removes the folder; the chat stays and can restore it. Only by hand: nothing is
 * released on a timer.
 */

const DAY_MS = 24 * 60 * 60 * 1000

let t: TestDesk
let repo: TestRepo

beforeEach(async () => {
  repo = makeRepo()
  t = await openTestDesk({ workspace: repo.path })
})

afterEach(async () => {
  await t.close()
  repo.remove()
})

const rootOf = (session: SessionDTO) => session.workspacePath
const overview = async () => t.json(t.get('/api/worktrees'))
/** Makes the chat look untouched for `days`. */
function idleFor(session: SessionDTO, days: number) {
  t.desk.db.query('UPDATE sessions SET updated_at = ? WHERE id = ?').run(Date.now() - days * DAY_MS, session.id)
}

test('lists each chat’s worktree with its size, and nothing for chats in the project folder', async () => {
  const session = await t.newSession({ worktree: true })
  await t.newSession()
  writeFileSync(join(rootOf(session), 'big.bin'), Buffer.alloc(512 * 1024))

  const { worktrees } = await overview()
  expect(worktrees).toHaveLength(1)
  const [entry] = worktrees as WorktreeEntryDTO[]
  expect(entry).toMatchObject({
    root: rootOf(session),
    branch: session.worktree?.branch,
    sessions: [{ id: session.id, title: session.title }],
    inUse: false,
  })
  expect(entry?.bytes ?? 0).toBeGreaterThanOrEqual(512 * 1024)
})

test('releasing frees the folder, keeps the work on the branch, and the chat can restore it', async () => {
  const session = await t.newSession({ worktree: true })
  writeFileSync(join(rootOf(session), 'feature.ts'), 'export const feature = true\n')

  const { released } = await t.json(t.post('/api/worktrees/release', { root: rootOf(session) }))
  expect(released).toMatchObject({ branch: session.worktree?.branch, saved: true })
  expect(released.sessions[0].worktree.missing).toBe(true)
  expect(existsSync(rootOf(session))).toBe(false)
  expect(repo.git('show', `${session.worktree?.branch}:feature.ts`)).toContain('feature = true')
  expect((await overview()).worktrees).toEqual([])

  const restored = await t.json(t.post(`/api/sessions/${session.id}/worktree/restore`))
  expect(restored.session.worktree.missing).toBe(false)
  expect(readFileSync(join(rootOf(session), 'feature.ts'), 'utf8')).toContain('feature = true')
})

test('only the desk’s own worktrees can be released', async () => {
  const refused = await t.post('/api/worktrees/release', { root: repo.path })
  expect(refused.status).toBe(400)
  expect(existsSync(join(repo.path, 'README.md'))).toBe(true)
})

test('a worktree folder no chat knows is listed, and released to its branch', async () => {
  const session = await t.newSession({ worktree: true })
  writeFileSync(join(rootOf(session), 'orphan.txt'), 'still mine\n')
  // The chat goes without its folder, the way a failed removal leaves it.
  t.desk.db.query('DELETE FROM sessions WHERE id = ?').run(session.id)

  const [entry] = (await overview()).worktrees as WorktreeEntryDTO[]
  expect(entry).toMatchObject({ root: rootOf(session), branch: session.worktree?.branch, sessions: [] })

  const { released } = await t.json(t.post('/api/worktrees/release', { root: rootOf(session) }))
  expect(released).toMatchObject({ branch: session.worktree?.branch, saved: true, sessions: [] })
  expect(repo.git('show', `${session.worktree?.branch}:orphan.txt`)).toBe('still mine')
})

test('a folder git no longer knows is deleted only when the user discards it', async () => {
  const loose = join(t.dir, 'data', 'worktrees', 'app', 'lost1234')
  mkdirSync(loose, { recursive: true })
  writeFileSync(join(loose, 'notes.txt'), 'unsaved\n')

  expect((await t.post('/api/worktrees/release', { root: loose })).status).toBe(409)
  expect(existsSync(loose)).toBe(true)
  await t.json(t.post('/api/worktrees/release', { root: loose, discard: true }))
  expect(existsSync(loose)).toBe(false)
})

test('a worktree with a terminal open in a browser is in use and is not released', async () => {
  const project = await t.project()
  const session = await t.newSession({ worktree: true })
  const { shell } = await t.json(t.post(`/api/projects/${project.id}/shells`, { sessionId: session.id }), 201)
  // A browser watching it.
  const watching = t.desk.shells.attach(shell.id, 0, () => {})
  try {
    expect(((await overview()).worktrees as WorktreeEntryDTO[])[0]?.inUse).toBe(true)
    expect((await t.post('/api/worktrees/release', { root: rootOf(session) })).status).toBe(409)
    expect(existsSync(rootOf(session))).toBe(true)
  } finally {
    watching.detach()
    await t.del(`/api/shells/${shell.id}`)
  }
})

test('a worktree idle for weeks stays until it is released by hand', async () => {
  const idle = await t.newSession({ worktree: true })
  idleFor(idle, 60)

  const [entry] = (await overview()).worktrees as WorktreeEntryDTO[]
  expect(entry).toMatchObject({ root: rootOf(idle), inUse: false })
  expect(existsSync(rootOf(idle))).toBe(true)
  // There is no setting to release by themselves.
  expect((await t.post('/api/worktrees/settings', { autoReleaseDays: 7 })).status).toBe(404)
  expect(existsSync(rootOf(idle))).toBe(true)
})
