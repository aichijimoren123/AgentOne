import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fauxAssistantMessage } from '@earendil-works/pi-ai'
import { createHub } from '../events/hub.ts'
import { makeRepo, type TestRepo } from '../fixtures/git-repo.ts'
import { FAUX_MODEL, openTestDesk, type TestDesk } from '../fixtures/test-desk.ts'
import type { SessionDTO, WorktreeEntryDTO } from '../types.ts'
import { createWorktreeManager } from './worktree-manager.ts'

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
/** The list once every folder in it is measured: the sizes follow the first answer. */
async function measuredOverview() {
  let last = await overview()
  await t.waitFor(async () => {
    last = await overview()
    return (last.worktrees as WorktreeEntryDTO[]).every((entry) => entry.bytes !== null)
  }, 'the worktrees were not measured')
  return last
}
/** Makes the chat look untouched for `days`. */
function idleFor(session: SessionDTO, days: number) {
  t.desk.db.query('UPDATE sessions SET updated_at = ? WHERE id = ?').run(Date.now() - days * DAY_MS, session.id)
}

test('lists each chat’s worktree with its size, and nothing for chats in the project folder', async () => {
  const session = await t.newSession({ worktree: true })
  await t.newSession()
  writeFileSync(join(rootOf(session), 'big.bin'), Buffer.alloc(512 * 1024))

  const { worktrees } = await measuredOverview()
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

test('the list does not wait for the sizes; one is measured again only after its chat did more', async () => {
  const session = await t.newSession({ worktree: true })
  const sizeNow = async () => ((await overview()).worktrees as WorktreeEntryDTO[])[0]?.bytes ?? null
  expect(await sizeNow()).toBeNull()
  await measuredOverview()
  const before = (await sizeNow()) ?? 0

  writeFileSync(join(rootOf(session), 'big.bin'), Buffer.alloc(512 * 1024))
  await Bun.sleep(100)
  expect(await sizeNow()).toBe(before)
  idleFor(session, 1)
  await t.waitFor(async () => ((await sizeNow()) ?? 0) >= before + 512 * 1024, 'it was not measured again')
})

test('the longest untouched come first', async () => {
  const [recent, old, older] = [
    await t.newSession({ worktree: true }),
    await t.newSession({ worktree: true }),
    await t.newSession({ worktree: true }),
  ]
  idleFor(old, 5)
  idleFor(older, 9)
  const { worktrees } = await overview()
  expect((worktrees as WorktreeEntryDTO[]).map((entry) => entry.root)).toEqual([older, old, recent].map(rootOf))
})

test('the folder that holds a project’s worktrees is not one of them', async () => {
  const session = await t.newSession({ worktree: true })
  const refused = await t.post('/api/worktrees/release', { root: dirname(rootOf(session)), discard: true })
  expect(refused.status).toBe(400)
  expect(existsSync(rootOf(session))).toBe(true)
})

test('pages hear when a browser opens a terminal in a worktree, and when it leaves', async () => {
  const project = await t.project()
  const session = await t.newSession({ worktree: true })
  const { shell } = await t.json(t.post(`/api/projects/${project.id}/shells`, { sessionId: session.id }), 201)
  await measuredOverview()
  const events = (await t.get('/api/events')).body!.getReader()
  const inUseOnceHeard = async () => {
    const decoder = new TextDecoder()
    for (let text = ''; !text.includes('event: worktrees');) text += decoder.decode((await events.read()).value)
    return ((await overview()).worktrees as WorktreeEntryDTO[])[0]?.inUse
  }
  try {
    const watching = (await t.get(`/api/shells/${shell.id}/stream`)).body!.getReader()
    await watching.read()
    expect(await inUseOnceHeard()).toBe(true)
    await watching.cancel()
    expect(await inUseOnceHeard()).toBe(false)
  } finally {
    await events.cancel()
    await t.del(`/api/shells/${shell.id}`)
  }
})

const trash = () => join(t.dir, 'data', 'worktrees', '.trash')
/** Puts a file nobody can delete in `folder`: the folder it is in is read-only. Returns that folder, from `folder`. */
function addUndeletable(folder: string) {
  const inside = join('node_modules', 'pkg')
  mkdirSync(join(folder, inside), { recursive: true })
  writeFileSync(join(folder, inside, 'file'), 'x')
  chmodSync(join(folder, inside), 0o555)
  return inside
}

test('files that cannot be deleted are not called freed: they stay listed with the reason until they go', async () => {
  const session = await t.newSession({ worktree: true })
  writeFileSync(join(rootOf(session), 'feature.ts'), 'export {}\n')
  writeFileSync(join(rootOf(session), '.gitignore'), 'node_modules\n')
  const inside = addUndeletable(rootOf(session))

  const { error } = await t.json(t.post('/api/worktrees/release', { root: rootOf(session) }), 500)
  expect(error).toContain('could not be deleted')
  // Released all the same: the work is on the branch, and the chat can restore it.
  expect(repo.git('show', `${session.worktree?.branch}:feature.ts`)).toBe('export {}')
  expect(existsSync(rootOf(session))).toBe(false)
  const [entry] = (await measuredOverview()).worktrees as WorktreeEntryDTO[]
  expect(entry).toMatchObject({ sessions: [], branch: null, inUse: false })
  expect(entry?.stuck).toContain('node_modules/pkg')
  expect(entry?.bytes).toBeGreaterThan(0)
  await t.json(t.post(`/api/sessions/${session.id}/worktree/restore`))
  expect(existsSync(join(rootOf(session), 'feature.ts'))).toBe(true)

  // Trying again fails the same way until the cause is gone.
  await t.json(t.post('/api/worktrees/release', { root: entry?.root }), 500)
  chmodSync(join(entry!.root, inside), 0o755)
  await t.json(t.post('/api/worktrees/release', { root: entry?.root }))
  expect(readdirSync(trash())).toEqual([])
  expect(((await overview()).worktrees as WorktreeEntryDTO[]).map((item) => item.root)).toEqual([rootOf(session)])
})

test('a deleted chat’s files that cannot be deleted are listed too', async () => {
  const session = await t.newSession({ worktree: true })
  writeFileSync(join(rootOf(session), '.gitignore'), 'node_modules\n')
  const inside = addUndeletable(rootOf(session))
  await t.json(t.del(`/api/sessions/${session.id}`))
  let entry: WorktreeEntryDTO | undefined
  await t.waitFor(async () => {
    entry = (await overview()).worktrees[0]
    return entry?.stuck !== undefined
  }, 'the folder left behind was not listed')
  chmodSync(join(entry!.root, inside), 0o755)
})

test('what a stopped desk left half deleted goes at the next start', async () => {
  const half = join(t.dir, 'data', 'worktrees', '.trash', 'half')
  mkdirSync(join(half, 'node_modules'), { recursive: true })
  createWorktreeManager({
    db: t.desk.db,
    hub: createHub(),
    agent: t.desk.agent,
    shells: t.desk.shells,
    dataDir: join(t.dir, 'data'),
  })
  await t.waitFor(() => !existsSync(half), 'the trash was not emptied')
})

const release = (session: SessionDTO) => t.json(t.post('/api/worktrees/release', { root: rootOf(session) }))
const send = (session: SessionDTO, content: string) =>
  t.post(`/api/sessions/${session.id}/messages`, { content, model: FAUX_MODEL })
/** Git in the chat's worktree, the way its agent runs it. */
const gitIn = (session: SessionDTO, ...args: string[]) =>
  Bun.spawnSync(['git', '-c', 'user.name=T', '-c', 'user.email=t@x', ...args], { cwd: rootOf(session) })
    .stdout.toString()
    .trim()
function commitIn(session: SessionDTO, file: string) {
  writeFileSync(join(rootOf(session), file), 'x\n')
  gitIn(session, 'add', '-A')
  gitIn(session, 'commit', '-qm', file)
}

test('a message to a released chat goes on where its agent was, and the agent knows what did not come back', async () => {
  const session = await t.newSession({ worktree: true })
  let read = ''
  t.faux.setResponses([
    fauxAssistantMessage('First.'),
    (context) => {
      read = JSON.stringify(context.messages)
      return fauxAssistantMessage('Second.')
    },
  ])
  await t.json(send(session, 'start'), 202)
  await t.settled(session.id)
  // The agent works on a branch of its own, for a pull request.
  gitIn(session, 'checkout', '-q', '-b', 'feat/login')
  commitIn(session, 'login.ts')
  expect(((await overview()).worktrees as WorktreeEntryDTO[])[0]?.branch).toBe('feat/login')
  expect((await release(session)).released.sessions[0].worktree).toMatchObject({ branch: 'feat/login', missing: true })

  await t.json(send(session, 'go on'), 202)
  await t.settled(session.id)
  expect(gitIn(session, 'branch', '--show-current')).toBe('feat/login')
  expect(existsSync(join(rootOf(session), 'login.ts'))).toBe(true)
  expect(read).toContain('released this chat')
  expect(read).toContain('feat/login')
  // The note is the agent's: the chat shows only what was said.
  expect((await t.messages(session.id)).map((message) => message.content)).toEqual([
    'start',
    'First.',
    'go on',
    'Second.',
  ])
})

test('commits an agent made on no branch survive a release, and the chat goes on from them', async () => {
  const session = await t.newSession({ worktree: true })
  gitIn(session, 'checkout', '-q', '--detach')
  commitIn(session, 'detached.ts')

  const { released } = await release(session)
  expect(released.branch).toBe(`${session.worktree?.branch}-2`)
  expect(repo.git('show', `${released.branch}:detached.ts`)).toBe('x')
  await t.json(t.post(`/api/sessions/${session.id}/worktree/restore`))
  expect(existsSync(join(rootOf(session), 'detached.ts'))).toBe(true)
})

test('a background turn in a released chat brings its worktree back too', async () => {
  const session = await t.newSession({ worktree: true })
  await release(session)
  t.faux.setResponses([fauxAssistantMessage('Noted.')])
  const outcome = await t.desk.agent.runWake(session.id, { batchId: 'w1', content: 'news', modelId: FAUX_MODEL })
  expect(outcome).toEqual({ status: 'completed' })
  expect(existsSync(rootOf(session))).toBe(true)
})

test('a message is refused with the reason when the worktree cannot come back, and nothing runs', async () => {
  const session = await t.newSession({ worktree: true })
  await release(session)
  repo.git('checkout', '-q', session.worktree!.branch)
  const elsewhere = await t.json(send(session, 'go on'), 500)
  expect(elsewhere.error).toContain('already used by worktree at')
  repo.git('checkout', '-q', 'main')
  repo.git('branch', '-D', session.worktree!.branch)
  const gone = await t.json(send(session, 'go on'), 409)
  expect(gone.error).toContain('no longer exists')
  expect(await t.messages(session.id)).toEqual([])
})

test('a message that comes in while a release is closing things keeps the worktree', async () => {
  const session = await t.newSession({ worktree: true })
  let working = false
  const { release: releaseNow } = createWorktreeManager({
    db: t.desk.db,
    hub: createHub(),
    agent: {
      ...t.desk.agent,
      isBusy: () => working,
      async closeSession() {
        working = true
      },
    },
    shells: t.desk.shells,
    dataDir: join(t.dir, 'data'),
  })
  await expect(releaseNow(rootOf(session))).rejects.toThrow(/is using this worktree/)
  expect(existsSync(rootOf(session))).toBe(true)
})

test('files and images sent to a released chat land in the folder that came back; a refused image brings nothing back', async () => {
  const session = await t.newSession({ worktree: true })
  await release(session)
  const png = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='
  async function upload(name: string, type: string, body: Buffer | string): Promise<string> {
    const headers = { cookie: t.cookie, 'content-type': type, 'x-file-name': name }
    const from = { requestIP: () => ({ address: '127.0.0.1' }) }
    return (await t.json(t.desk.app.request('/api/uploads', { method: 'POST', headers, body }, from), 201)).upload.id
  }
  const message = (images: string[], files: string[]) =>
    t.post(`/api/sessions/${session.id}/messages`, {
      content: 'look',
      model: FAUX_MODEL,
      images: images.map((id) => ({ upload: id })),
      files,
    })

  expect((await message([await upload('broken.png', 'image/png', 'not a picture')], [])).status).toBe(400)
  expect(existsSync(rootOf(session))).toBe(false)

  const shot = await upload('shot.png', 'image/png', Buffer.from(png, 'base64'))
  const notes = await upload('notes.md', 'text/markdown', '# notes')
  t.faux.setResponses([fauxAssistantMessage('Seen.')])
  await t.json(message([shot], [notes]), 202)
  await t.settled(session.id)
  const attached = join(rootOf(session), '.agentone', 'attachments')
  expect(existsSync(join(attached, shot, 'shot.png'))).toBe(true)
  expect(readFileSync(join(attached, notes, 'notes.md'), 'utf8')).toBe('# notes')
  expect((await t.messages(session.id)).at(-1)?.content).toBe('Seen.')
})
