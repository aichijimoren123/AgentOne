import { afterEach, beforeEach, expect, test } from 'bun:test'
import { makeRepo, type TestRepo } from '../fixtures/git-repo.ts'
import { openTestDesk, type TestDesk } from '../fixtures/test-desk.ts'
import type { GitHubFetch } from './github-api.ts'

/**
 * A chat's pull request is the one opened from the branch the chat works on, in the repository its `origin`
 * remote names, read through GitHub's API with the token from Settings → GitHub (docs/plan/desk-gaps.md D18).
 * GitHub is faked here: tests never reach it.
 */

let t: TestDesk
let repo: TestRepo
let calls: string[]
let answer: (path: string, init?: RequestInit) => Response

const githubFetch: GitHubFetch = async (input, init) => {
  const url = new URL(input)
  calls.push(`${url.pathname}${url.search}`)
  return answer(`${url.pathname}${url.search}`, init)
}

const USER = { login: 'octo', avatar_url: 'https://avatars.example/octo' }

beforeEach(async () => {
  repo = makeRepo()
  repo.git('checkout', '-q', '-b', 'feature/pr-page')
  repo.git('remote', 'add', 'origin', 'git@github.com:acme/app.git')
  calls = []
  answer = (path) => (path === '/user' ? Response.json(USER) : Response.json([]))
  t = await openTestDesk({ workspace: repo.path, githubFetch })
})

afterEach(async () => {
  await t.close()
  repo.remove()
})

const PULL = {
  number: 12,
  title: 'Add the PR page',
  html_url: 'https://github.com/acme/app/pull/12',
  state: 'open',
  merged_at: null,
  draft: false,
  head: { ref: 'feature/pr-page' },
  base: { ref: 'main' },
}

const FIND = '/repos/acme/app/pulls?state=all&per_page=20&head=acme%3Afeature%2Fpr-page'

async function connect() {
  await t.json(t.put('/api/github/token', { token: 'ghp_test' }))
  calls = []
}

test("a chat's pull request is the one from its folder's branch", async () => {
  await connect()
  const session = await t.newSession()
  answer = (path, init) => {
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer ghp_test')
    return Response.json(path === FIND ? [PULL] : [])
  }

  const body = await t.json(t.get(`/api/sessions/${session.id}/pull-request`))
  expect(body.pullRequest).toMatchObject({
    number: 12,
    state: 'open',
    headRefName: 'feature/pr-page',
    repo: 'acme/app',
  })
  expect(calls).toEqual([FIND])

  // Asked again within the minute: the same answer, without asking GitHub.
  await t.json(t.get(`/api/sessions/${session.id}/pull-request`))
  expect(calls).toHaveLength(1)
  // `fresh=1` (a turn just ended, the page was refreshed) asks GitHub again.
  await t.json(t.get(`/api/sessions/${session.id}/pull-request?fresh=1`))
  expect(calls).toHaveLength(2)
})

test('no pull request, or no token, is simply none', async () => {
  const session = await t.newSession()
  // Not connected: GitHub is not asked at all.
  const unconnected = await t.json(t.get(`/api/sessions/${session.id}/pull-request`))
  expect(unconnected.pullRequest).toBeNull()
  expect(unconnected.unavailable).toContain('Connect GitHub')
  expect(calls).toHaveLength(0)

  await connect()
  expect((await t.json(t.get(`/api/sessions/${session.id}/pull-request?fresh=1`))).pullRequest).toBeNull()

  // A token GitHub stops accepting reads as not connected, not as an error.
  answer = () => Response.json({ message: 'Bad credentials' }, { status: 401 })
  const refused = await t.json(t.get(`/api/sessions/${session.id}/pull-request?fresh=1`))
  expect(refused.pullRequest).toBeNull()
  expect(refused.unavailable).toContain('refused the token')
})

test('the detail and the files are read by number in the same repository', async () => {
  await connect()
  const session = await t.newSession()
  answer = (path) => {
    if (path === '/repos/acme/app/pulls/12')
      return Response.json({ ...PULL, body: 'Hello', additions: 3, deletions: 1, changed_files: 1 })
    if (path === '/repos/acme/app/pulls/12/files?per_page=100') {
      return Response.json([
        { filename: 'src/app.ts', status: 'modified', additions: 3, deletions: 1, patch: '@@ -1 +1 @@' },
      ])
    }
    return Response.json([])
  }
  const detail = await t.json(t.get(`/api/sessions/${session.id}/pull-request/12`))
  expect(detail.pullRequest).toMatchObject({ number: 12, body: 'Hello', additions: 3, changedFiles: 1 })
  expect(calls).toContain('/repos/acme/app/pulls/12')

  const files = await t.json(t.get(`/api/sessions/${session.id}/pull-request/12/files`))
  expect(files.files).toEqual([
    { path: 'src/app.ts', status: 'modified', additions: 3, deletions: 1, patch: '@@ -1 +1 @@' },
  ])
  expect(calls.at(-1)).toBe('/repos/acme/app/pulls/12/files?per_page=100')
  // A repository that is not one of the folder's remotes is never read.
  await t.json(t.get(`/api/sessions/${session.id}/pull-request/12?repo=someone/else&fresh=1`))
  expect(calls.every((call) => call === '/user' || call.startsWith('/repos/acme/app/'))).toBe(true)

  await t.json(t.get(`/api/sessions/${session.id}/pull-request/abc`), 400)
  await t.json(t.get(`/api/sessions/nope/pull-request`), 404)
})

test('a GitHub failure on the detail is an error the page can show', async () => {
  await connect()
  const session = await t.newSession()
  answer = () => Response.json({ message: 'Server Error' }, { status: 500 })
  const body = await t.json(t.get(`/api/sessions/${session.id}/pull-request/99`), 502)
  expect(body.error).toContain('Server Error')
  answer = () => Response.json({ message: 'Not Found' }, { status: 404 })
  const missing = await t.json(t.get(`/api/sessions/${session.id}/pull-request/99?fresh=1`), 404)
  expect(missing.error).toContain('#99')
})

test('a detached HEAD has no branch, so no pull request and no GitHub request', async () => {
  await connect()
  repo.git('checkout', '-q', '--detach')
  const session = await t.newSession()
  expect((await t.json(t.get(`/api/sessions/${session.id}/pull-request`))).pullRequest).toBeNull()
  expect(calls).toHaveLength(0)
})

test('a folder whose remotes are not on GitHub has no pull request', async () => {
  await connect()
  repo.git('remote', 'set-url', 'origin', 'git@gitlab.com:acme/app.git')
  const session = await t.newSession()
  expect((await t.json(t.get(`/api/sessions/${session.id}/pull-request`))).pullRequest).toBeNull()
  expect(calls).toHaveLength(0)
})

test('Settings → GitHub: a token is checked, saved without ever being sent back, and removed', async () => {
  expect(await t.json(t.get('/api/github'))).toEqual({ connected: false, source: null, user: null, scopes: null })

  answer = () => Response.json({ message: 'Bad credentials' }, { status: 401 })
  const refused = await t.json(t.put('/api/github/token', { token: 'ghp_wrong' }), 400)
  expect(refused.error).toBe('GitHub refused this token.')
  expect((await t.json(t.get('/api/github'))).connected).toBe(false)

  answer = () => Response.json(USER, { headers: { 'x-oauth-scopes': 'repo, read:org' } })
  await connect()
  const status = await t.json(t.get('/api/github'))
  expect(status).toEqual({
    connected: true,
    source: 'stored',
    user: { login: 'octo', avatarUrl: 'https://avatars.example/octo' },
    scopes: ['repo', 'read:org'],
  })
  expect(JSON.stringify(status)).not.toContain('ghp_test')

  const removed = await t.json(t.del('/api/github/token'))
  expect(removed.connected).toBe(false)
})
