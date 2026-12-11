import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeRepo, type TestRepo } from '../fixtures/git-repo.ts'
import { openTestDesk, type TestDesk } from '../fixtures/test-desk.ts'

/**
 * Files, Changes and terminals can be asked about one chat: `session=<id>` (`sessionId` for a new
 * terminal) makes them work in the folder that chat works in (docs/plan/lody-m2.md §3.1). Today that is
 * the project folder; a chat with a worktree of its own will differ. A chat from another project, or one
 * that does not exist, is a 404 — a chat id must never open some other folder.
 */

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

test('naming a chat of the project reads the same folder as the project', async () => {
  const project = await t.project()
  const session = await t.newSession()
  repo.write('src/app.ts', 'export const answer = 43\n')

  const byProject = await t.json(t.get(`/api/projects/${project.id}/files?path=src`))
  const byChat = await t.json(t.get(`/api/projects/${project.id}/files?path=src&session=${session.id}`))
  expect(byChat).toEqual(byProject)

  const file = await t.json(t.get(`/api/projects/${project.id}/file?path=src/app.ts&session=${session.id}`))
  expect(file.content).toContain('43')

  const changes = await t.json(t.get(`/api/projects/${project.id}/changes?session=${session.id}`))
  expect(changes.files.map((item: { path: string }) => item.path)).toEqual(['src/app.ts'])

  const patch = await t.json(t.get(`/api/projects/${project.id}/changes/patch?session=${session.id}`))
  expect(patch.patch).toContain('+export const answer = 43')

  const changed = await t.json(t.get(`/api/projects/${project.id}/changes/file?path=src/app.ts&session=${session.id}`))
  expect(changed.oldFile.contents).toContain('42')
  expect(changed.newFile.contents).toContain('43')

  const shell = await t.json(t.post(`/api/projects/${project.id}/shells`, { sessionId: session.id }), 201)
  expect(shell.shell.cwd).toBe(repo.path)
  // A chat without a worktree shares the project folder's terminals.
  expect(shell.shell.sessionId).toBeNull()
  await t.del(`/api/shells/${shell.shell.id}`)
})

test('a chat from another project, or none at all, opens nothing', async () => {
  const first = await t.project()
  const otherFolder = join(t.dir, 'other')
  mkdirSync(otherFolder)
  writeFileSync(join(otherFolder, 'secret.txt'), 'not for the first project\n')
  const other = await t.addProject('Other', otherFolder)
  const foreign = await t.newSession({ projectId: other.id })

  for (const sessionId of [foreign.id, 'sess_missing']) {
    const paths = [
      `/api/projects/${first.id}/files?session=${sessionId}`,
      `/api/projects/${first.id}/file?path=README.md&session=${sessionId}`,
      `/api/projects/${first.id}/files/search?q=secret&session=${sessionId}`,
      `/api/projects/${first.id}/changes?session=${sessionId}`,
      `/api/projects/${first.id}/changes/patch?session=${sessionId}`,
      `/api/projects/${first.id}/changes/file?path=README.md&session=${sessionId}`,
    ]
    for (const path of paths) expect([path, (await t.get(path)).status]).toEqual([path, 404])
    expect((await t.post(`/api/projects/${first.id}/shells`, { sessionId })).status).toBe(404)
  }
})
