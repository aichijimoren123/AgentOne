import { afterEach, beforeEach, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { makeRepo, type TestRepo } from '../fixtures/git-repo.ts'
import { FAUX_MODEL, openTestDesk, type TestDesk } from '../fixtures/test-desk.ts'
import type { SessionDTO } from '../types.ts'
import { ensurePiProjectSessionDir } from './pi-session-sync.ts'

/**
 * A chat in a git worktree of its own (docs/plan/lody-m2.md). The agent works there on a new branch;
 * Files, Changes and terminals asked about the chat show that folder; the project folder and other
 * chats are untouched. Deleting the chat removes the folder and keeps the work on the branch.
 */

const TURN_TIMEOUT_MS = 25_000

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

/** One turn in which the agent writes `path` and says so. */
async function agentWrites(session: SessionDTO, path: string, content: string) {
  t.faux.setResponses([
    fauxAssistantMessage([fauxToolCall('write', { path, content })], { stopReason: 'toolUse' }),
    fauxAssistantMessage('Written.'),
  ])
  await t.post(`/api/sessions/${session.id}/messages`, { content: `Write ${path}`, model: FAUX_MODEL })
  await t.settled(session.id)
}

test(
  'a chat started in its own worktree works there, on a new branch',
  async () => {
    const session = await t.newSession({ worktree: true })
    expect(session.worktree).toMatchObject({ baseRef: 'main', missing: false })
    expect(session.worktree?.branch).toMatch(/^desk\/[a-z0-9]{8}$/)
    expect(session.worktree?.baseCommit).toBe(repo.git('rev-parse', 'HEAD'))
    expect(session.projectPath).toBe(repo.path)
    expect(session.workspacePath).not.toBe(repo.path)
    expect(session.workspacePath.startsWith(join(t.dir, 'data', 'worktrees'))).toBe(true)

    await agentWrites(session, 'src/app.ts', 'export const answer = 7\n')
    expect(readFileSync(join(session.workspacePath, 'src/app.ts'), 'utf8')).toContain('7')
    // The project folder never saw it.
    expect(readFileSync(join(repo.path, 'src/app.ts'), 'utf8')).toContain('42')
  },
  TURN_TIMEOUT_MS,
)

test(
  'Files, Changes and terminals asked about the chat show its worktree',
  async () => {
    const project = await t.project()
    const session = await t.newSession({ worktree: true })
    await agentWrites(session, 'src/app.ts', 'export const answer = 7\n')

    const file = await t.json(t.get(`/api/projects/${project.id}/file?path=src/app.ts&session=${session.id}`))
    expect(file.content).toContain('7')
    const mainFile = await t.json(t.get(`/api/projects/${project.id}/file?path=src/app.ts`))
    expect(mainFile.content).toContain('42')

    const changes = await t.json(t.get(`/api/projects/${project.id}/changes?session=${session.id}`))
    expect(changes.branch).toBe(session.worktree?.branch)
    expect(changes.files.map((item: { path: string }) => item.path)).toEqual(['src/app.ts'])
    expect((await t.json(t.get(`/api/projects/${project.id}/changes`))).files).toEqual([])

    const shell = await t.json(t.post(`/api/projects/${project.id}/shells`, { sessionId: session.id }), 201)
    expect(shell.shell).toMatchObject({ cwd: session.workspacePath, sessionId: session.id })
    await t.del(`/api/shells/${shell.shell.id}`)
  },
  TURN_TIMEOUT_MS,
)

test(
  'Branch changes compare with where the chat started, not with a guess at the base',
  async () => {
    // The project folder is on `release`, which has a commit main does not. The chat's branch has no
    // upstream, so guessing its base would pick main and count release's commit as the chat's work.
    repo.git('checkout', '-q', '-b', 'release')
    repo.write('release.md', 'release only\n')
    repo.git('add', '-A')
    repo.git('commit', '-q', '-m', 'release only')
    const project = await t.project()
    const session = await t.newSession({ worktree: true })
    expect(session.worktree?.baseRef).toBe('release')
    // release moves on after the chat started; that commit is not the chat's work either.
    repo.write('later.md', 'release moved\n')
    repo.git('add', '-A')
    repo.git('commit', '-q', '-m', 'later on release')
    await agentWrites(session, 'feature.ts', 'export const feature = true\n')

    const branch = await t.json(t.get(`/api/projects/${project.id}/changes?mode=branch&session=${session.id}`))
    expect(branch.base).toBe('release')
    expect(branch.files.map((item: { path: string }) => item.path)).toEqual(['feature.ts'])
    const patch = await t.json(t.get(`/api/projects/${project.id}/changes/patch?mode=branch&session=${session.id}`))
    expect(patch.patch).toContain('feature.ts')
    expect(patch.patch).not.toContain('release.md')
    expect(patch.patch).not.toContain('later.md')
    const file = await t.json(
      t.get(`/api/projects/${project.id}/changes/file?mode=branch&path=feature.ts&session=${session.id}`),
    )
    expect(file.oldFile).toBeNull()
  },
  TURN_TIMEOUT_MS,
)

test(
  'two chats in worktrees write the same file without touching each other',
  async () => {
    const one = await t.newSession({ worktree: true })
    const two = await t.newSession({ worktree: true })
    expect(one.worktree?.branch).not.toBe(two.worktree?.branch)
    await agentWrites(one, 'notes.md', 'from chat one\n')
    await agentWrites(two, 'notes.md', 'from chat two\n')
    expect(readFileSync(join(one.workspacePath, 'notes.md'), 'utf8')).toBe('from chat one\n')
    expect(readFileSync(join(two.workspacePath, 'notes.md'), 'utf8')).toBe('from chat two\n')
    expect(existsSync(join(repo.path, 'notes.md'))).toBe(false)
  },
  TURN_TIMEOUT_MS * 2,
)

test(
  'deleting the chat removes its worktree and its terminals, and keeps the work on the branch',
  async () => {
    const project = await t.project()
    const session = await t.newSession({ worktree: true })
    await agentWrites(session, 'feature.ts', 'export const feature = true\n')
    const shell = await t.json(t.post(`/api/projects/${project.id}/shells`, { sessionId: session.id }), 201)

    const deleted = await t.json(t.del(`/api/sessions/${session.id}`))
    expect(deleted.worktree).toEqual({ branch: session.worktree?.branch, saved: true })
    expect(existsSync(session.workspacePath)).toBe(false)
    expect(repo.git('show', `${session.worktree?.branch}:feature.ts`)).toContain('feature = true')
    await t.waitFor(
      async () => (await t.get(`/api/shells/${shell.shell.id}`)).status === 404,
      'the terminal stayed open',
    )
  },
  TURN_TIMEOUT_MS,
)

test(
  'a lost worktree shows as missing, and comes back from its branch',
  async () => {
    const session = await t.newSession({ worktree: true })
    await agentWrites(session, 'feature.ts', 'export const feature = true\n')
    // Committed on the branch, then the folder is removed behind the desk's back.
    const git = (...args: string[]) =>
      Bun.spawnSync(['git', '-c', 'user.name=T', '-c', 'user.email=t@e.x', '-c', 'commit.gpgsign=false', ...args], {
        cwd: session.workspacePath,
      })
    git('add', '-A')
    git('commit', '-qm', 'feature')
    rmSync(session.workspacePath, { recursive: true, force: true })

    const { sessions } = await t.json(t.get('/api/sessions'))
    expect((sessions as SessionDTO[]).find((item) => item.id === session.id)?.worktree?.missing).toBe(true)

    const restored = await t.json(t.post(`/api/sessions/${session.id}/worktree/restore`))
    expect(restored.session.worktree.missing).toBe(false)
    expect(readFileSync(join(session.workspacePath, 'feature.ts'), 'utf8')).toContain('feature = true')
  },
  TURN_TIMEOUT_MS,
)

test('a pi CLI chat started in a worktree joins its project and shares the worktree', async () => {
  const session = await t.newSession({ worktree: true })
  const before = (await t.json(t.get('/api/projects'))).projects.length

  const cli = SessionManager.create(
    session.workspacePath,
    ensurePiProjectSessionDir(session.workspacePath, join(t.dir, 'pi-agent')),
  )
  cli.appendMessage({ role: 'user', content: 'From the terminal', timestamp: Date.now() })
  cli.appendMessage(fauxAssistantMessage('Hi from pi.'))

  const { sessions } = await t.json(t.get('/api/sessions'))
  const joined = (sessions as SessionDTO[]).find((item) => item.id !== session.id)
  expect(joined).toMatchObject({ projectId: session.projectId, workspacePath: session.workspacePath })
  expect(joined?.worktree?.branch).toBe(session.worktree?.branch)
  expect((await t.json(t.get('/api/projects'))).projects).toHaveLength(before)

  // Deleting one of the two leaves the folder for the other.
  const deleted = await t.json(t.del(`/api/sessions/${session.id}`))
  expect(deleted.worktree).toBeNull()
  expect(existsSync(session.workspacePath)).toBe(true)
})

test('a pi CLI chat in a worktree no chat knows becomes nothing, not a project', async () => {
  const orphan = join(t.dir, 'data', 'worktrees', 'app', 'gone1234')
  mkdirSync(orphan, { recursive: true })
  const before = (await t.json(t.get('/api/projects'))).projects.length
  const cli = SessionManager.create(orphan, ensurePiProjectSessionDir(orphan, join(t.dir, 'pi-agent')))
  cli.appendMessage({ role: 'user', content: 'Lost', timestamp: Date.now() })
  cli.appendMessage(fauxAssistantMessage('Still here.'))

  const { sessions } = await t.json(t.get('/api/sessions'))
  expect(sessions).toEqual([])
  expect((await t.json(t.get('/api/projects'))).projects).toHaveLength(before)
})

test('a project that is not a git repository cannot have one, and no chat is left behind', async () => {
  const plain = mkdtempSync(join(tmpdir(), 'agent-desk-plain-'))
  try {
    const project = await t.addProject('Plain', plain)
    const refused = await t.post('/api/sessions', { projectId: project.id, worktree: true })
    expect(refused.status).toBe(400)
    expect(((await refused.json()) as { error: string }).error).toContain('not a git repository')
    expect((await t.json(t.get('/api/sessions'))).sessions).toEqual([])
  } finally {
    rmSync(plain, { recursive: true, force: true })
  }
})

test('a chat can start its worktree from another branch, listed by the project', async () => {
  repo.git('branch', 'feature')
  const project = await t.project()
  const listed = await t.json(t.get(`/api/projects/${project.id}/branches`))
  expect(listed.current).toBe('main')
  expect([...listed.branches].sort()).toEqual(['feature', 'main'])

  const session = await t.newSession({ worktree: true, worktreeBase: 'feature' })
  expect(session.worktree).toMatchObject({ baseRef: 'feature', missing: false })
  expect(session.worktree?.baseCommit).toBe(repo.git('rev-parse', 'feature'))

  const refused = await t.post('/api/sessions', { projectId: project.id, worktree: true, worktreeBase: 'gone' })
  expect(refused.status).toBe(400)
  expect(((await refused.json()) as { error: string }).error).toContain('There is no branch gone')
  expect((await t.json(t.get('/api/sessions'))).sessions).toHaveLength(1)
})

test('a chat without a worktree is as before', async () => {
  const session = await t.newSession()
  expect(session.worktree).toBeNull()
  expect(session.workspacePath).toBe(session.projectPath)
  const deleted = await t.json(t.del(`/api/sessions/${session.id}`))
  expect(deleted).toEqual({ ok: true, worktree: null })
})
