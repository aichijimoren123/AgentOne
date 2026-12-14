import { afterEach, beforeEach, expect, test } from 'bun:test'
import { makeRepo, type TestRepo } from '../fixtures/git-repo.ts'
import { openTestDesk, type TestDesk } from '../fixtures/test-desk.ts'
import type { GhResult, GhRunner } from './pull-requests.ts'

/**
 * A chat's pull request is the one opened from the branch the chat works on, read with `gh` in the chat's
 * folder (docs/plan/desk-gaps.md D18). `gh` is faked here: tests never reach GitHub.
 */

let t: TestDesk
let repo: TestRepo
let calls: { args: string[]; cwd: string }[]
let answer: (args: string[]) => GhResult

const gh: GhRunner = async (args, cwd) => {
  calls.push({ args, cwd })
  return answer(args)
}

const ok = (value: unknown): GhResult => ({ ok: true, stdout: JSON.stringify(value), stderr: '' })

beforeEach(async () => {
  repo = makeRepo()
  repo.git('checkout', '-q', '-b', 'feature/pr-page')
  calls = []
  answer = () => ({ ok: false, stdout: '', stderr: 'no pull requests found' })
  t = await openTestDesk({ workspace: repo.path, gh })
})

afterEach(async () => {
  await t.close()
  repo.remove()
})

const SUMMARY = {
  number: 12,
  title: 'Add the PR page',
  url: 'https://github.com/acme/app/pull/12',
  state: 'OPEN',
  isDraft: false,
  headRefName: 'feature/pr-page',
  baseRefName: 'main',
}

test("a chat's pull request is the one from its folder's branch", async () => {
  const session = await t.newSession()
  answer = (args) => (args[2] === 'feature/pr-page' ? ok(SUMMARY) : { ok: false, stdout: '', stderr: 'none' })

  const body = await t.json(t.get(`/api/sessions/${session.id}/pull-request`))
  expect(body.pullRequest).toMatchObject({ number: 12, state: 'open', headRefName: 'feature/pr-page' })
  expect(calls).toHaveLength(1)
  expect(calls[0].args.slice(0, 3)).toEqual(['pr', 'view', 'feature/pr-page'])
  expect(calls[0].cwd).toBe(repo.path)

  // Asked again within the minute: the same answer, without running gh.
  await t.json(t.get(`/api/sessions/${session.id}/pull-request`))
  expect(calls).toHaveLength(1)
  // `fresh=1` (a turn just ended, the page was refreshed) asks gh again.
  await t.json(t.get(`/api/sessions/${session.id}/pull-request?fresh=1`))
  expect(calls).toHaveLength(2)
})

test('no pull request, or no signed-in gh, is simply none', async () => {
  const session = await t.newSession()
  expect((await t.json(t.get(`/api/sessions/${session.id}/pull-request`))).pullRequest).toBeNull()

  answer = () => ({ ok: false, stdout: '', stderr: 'You are not logged into any GitHub hosts. Run gh auth login' })
  const body = await t.json(t.get(`/api/sessions/${session.id}/pull-request?fresh=1`))
  expect(body.pullRequest).toBeNull()
  expect(body.unavailable).toContain('gh auth login')
})

test('the detail and the files are read by number in the same folder', async () => {
  const session = await t.newSession()
  answer = (args) => {
    if (args[0] === 'pr') return ok({ ...SUMMARY, body: 'Hello', additions: 3, deletions: 1, changedFiles: 1 })
    return {
      ok: true,
      stdout: `${JSON.stringify({ filename: 'src/app.ts', status: 'modified', additions: 3, deletions: 1, patch: '@@ -1 +1 @@' })}\n`,
      stderr: '',
    }
  }
  const detail = await t.json(t.get(`/api/sessions/${session.id}/pull-request/12`))
  expect(detail.pullRequest).toMatchObject({ number: 12, body: 'Hello', additions: 3, changedFiles: 1 })
  expect(calls.at(-1)?.args.slice(0, 3)).toEqual(['pr', 'view', '12'])

  const files = await t.json(t.get(`/api/sessions/${session.id}/pull-request/12/files`))
  expect(files.files).toEqual([
    { path: 'src/app.ts', status: 'modified', additions: 3, deletions: 1, patch: '@@ -1 +1 @@' },
  ])
  expect(calls.at(-1)?.args[1]).toBe('repos/{owner}/{repo}/pulls/12/files?per_page=100')
  expect(calls.every((call) => call.cwd === repo.path)).toBe(true)

  await t.json(t.get(`/api/sessions/${session.id}/pull-request/abc`), 400)
  await t.json(t.get(`/api/sessions/nope/pull-request`), 404)
})

test('a gh failure on the detail is an error the page can show', async () => {
  const session = await t.newSession()
  answer = () => ({
    ok: false,
    stdout: '',
    stderr: 'GraphQL: Could not resolve to a PullRequest with the number of 99.',
  })
  const body = await t.json(t.get(`/api/sessions/${session.id}/pull-request/99`), 502)
  expect(body.error).toContain('Could not resolve')
})

test('a detached HEAD has no branch, so no pull request and no gh', async () => {
  repo.git('checkout', '-q', '--detach')
  const session = await t.newSession()
  expect((await t.json(t.get(`/api/sessions/${session.id}/pull-request`))).pullRequest).toBeNull()
  expect(calls).toHaveLength(0)
})
