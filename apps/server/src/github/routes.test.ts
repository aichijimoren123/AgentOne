import { afterEach, beforeEach, expect, test } from 'bun:test'
import { insertMessage } from '../chat/session-store.ts'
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

/** A tool call in the chat's transcript, as the agent's bash tool records it. */
function ranCommand(sessionId: string, command: string, output: string) {
  insertMessage(t.desk.db, {
    sessionId,
    role: 'tool',
    toolName: 'bash',
    toolInput: { command },
    toolStatus: 'done',
    content: output,
    status: 'complete',
  })
}

const pull = (number: number, extra: Record<string, unknown> = {}) => ({
  ...PULL,
  number,
  html_url: `https://github.com/acme/app/pull/${number}`,
  ...extra,
})

test('a chat keeps the PRs it created after its folder goes back to main', async () => {
  await connect()
  repo.git('checkout', '-q', 'main')
  const session = await t.newSession()
  ranCommand(session.id, 'gh pr create --fill', 'https://github.com/acme/app/pull/62\n')
  ranCommand(session.id, 'gh pr view 57', 'https://github.com/acme/app/pull/57\n')
  ranCommand(session.id, 'gh pr create --fill', 'https://github.com/acme/app/pull/64\n')
  answer = (path) => {
    if (path === '/repos/acme/app/pulls/62')
      return Response.json(pull(62, { state: 'closed', merged_at: '2026-12-15T10:06:17Z' }))
    if (path === '/repos/acme/app/pulls/64') return Response.json(pull(64))
    return Response.json([])
  }

  const body = await t.json(t.get(`/api/sessions/${session.id}/pull-requests`))
  expect(body.unavailable).toBeUndefined()
  expect(
    body.pullRequests.map((item: { number: number; source: string; summary: { state: string } }) => [
      item.number,
      item.source,
      item.summary.state,
    ]),
  ).toEqual([
    [62, 'created', 'merged'],
    [64, 'created', 'open'],
  ])
  // Only viewed, not made here: #57 is not the chat's.
  expect(calls.some((call) => call.includes('/pulls/57'))).toBe(false)
  // The main one: the open PR wins over the newer-or-older merged one.
  expect((await t.json(t.get(`/api/sessions/${session.id}/pull-request`))).pullRequest.number).toBe(64)
})

test('without a token, the PRs the chat made are still listed, with their links', async () => {
  const session = await t.newSession()
  ranCommand(session.id, 'gh pr create --fill', 'https://github.com/acme/app/pull/62\n')
  const body = await t.json(t.get(`/api/sessions/${session.id}/pull-requests`))
  expect(body.unavailable).toContain('Connect GitHub')
  expect(body.pullRequests).toEqual([
    { repo: 'acme/app', number: 62, url: 'https://github.com/acme/app/pull/62', source: 'created', summary: null },
  ])
  expect(calls).toHaveLength(0)
})

test('a pushed branch finds the PR opened from it later; the branch’s PR is kept as the chat’s', async () => {
  await connect()
  const session = await t.newSession()
  ranCommand(
    session.id,
    'git push -u origin fix/dark',
    "remote: Create a pull request for 'fix/dark' on GitHub by visiting:\nremote:      https://github.com/acme/app/pull/new/fix/dark\n",
  )
  answer = (path) => {
    if (path === FIND) return Response.json([PULL])
    if (path === '/repos/acme/app/pulls?state=all&per_page=20&head=acme%3Afix%2Fdark') return Response.json([pull(65)])
    return Response.json([])
  }
  const body = await t.json(t.get(`/api/sessions/${session.id}/pull-requests`))
  // The pushed branch was seen first (in the transcript), the checked-out branch's PR when first looked up.
  expect(body.pullRequests.map((item: { number: number; source: string }) => [item.number, item.source])).toEqual([
    [65, 'pushed'],
    [12, 'branch'],
  ])

  // The folder moves on to another branch: #12 stays the chat's.
  repo.git('checkout', '-q', 'main')
  answer = (path) => {
    if (path === '/repos/acme/app/pulls/12') return Response.json(PULL)
    if (path === '/repos/acme/app/pulls/65') return Response.json(pull(65))
    return Response.json([])
  }
  const later = await t.json(t.get(`/api/sessions/${session.id}/pull-requests?fresh=1`))
  expect(later.pullRequests.map((item: { number: number }) => item.number).sort()).toEqual([12, 65])
})

test('a PR linked by hand, and removed by hand for good', async () => {
  await connect()
  repo.git('checkout', '-q', 'main')
  const session = await t.newSession()
  ranCommand(session.id, 'gh pr create --fill', 'https://github.com/acme/app/pull/62\n')
  answer = (path) => {
    const number = /\/pulls\/(\d+)$/.exec(path)?.[1]
    return Response.json(number ? pull(Number(number)) : [])
  }

  await t.json(t.post(`/api/sessions/${session.id}/pull-requests`, { ref: 'nonsense' }), 400)
  const linked = await t.json(t.post(`/api/sessions/${session.id}/pull-requests`, { ref: '#70' }), 201)
  expect(
    linked.pullRequests.map((item: { number: number; source: string }) => `${item.number}:${item.source}`),
  ).toEqual(['62:created', '70:manual'])

  const removed = await t.json(t.del(`/api/sessions/${session.id}/pull-requests/62?repo=acme/app`))
  expect(removed.pullRequests.map((item: { number: number }) => item.number)).toEqual([70])
  // The transcript is read again on every look; #62 stays removed.
  const again = await t.json(t.get(`/api/sessions/${session.id}/pull-requests?fresh=1`))
  expect(again.pullRequests.map((item: { number: number }) => item.number)).toEqual([70])
  await t.json(t.del(`/api/sessions/${session.id}/pull-requests/62`), 400)
})

test('the detail of a linked PR in another repository is readable; an unrelated repository is not', async () => {
  await connect()
  const session = await t.newSession()
  ranCommand(session.id, 'gh pr create --repo acme/docs --fill', 'https://github.com/acme/docs/pull/3\n')
  answer = (path) => {
    if (path === '/repos/acme/docs/pulls/3')
      return Response.json({ ...pull(3), html_url: 'https://github.com/acme/docs/pull/3' })
    return Response.json([])
  }
  await t.json(t.get(`/api/sessions/${session.id}/pull-requests`))
  const detail = await t.json(t.get(`/api/sessions/${session.id}/pull-request/3?repo=acme/docs`))
  expect(detail.pullRequest.repo).toBe('acme/docs')
  calls = []
  await t.json(t.get(`/api/sessions/${session.id}/pull-request/3?repo=evil/repo`), 502).catch(() => {})
  expect(calls.some((call) => call.startsWith('/repos/evil/'))).toBe(false)
})

test('Connect GitHub in one tap: off to GitHub with a browser cookie, back through the callback, linked', async () => {
  await t.close()
  repo.remove()
  repo = makeRepo()
  calls = []
  answer = (path) => {
    if (path === '/login/oauth/access_token') return Response.json({ access_token: 'ghu_web', expires_in: 28800 })
    if (path === '/user') return Response.json({ id: 42, login: 'octo', avatar_url: null })
    if (path.startsWith('/user/installations')) return Response.json({ total_count: 1 })
    return Response.json([])
  }
  t = await openTestDesk({
    workspace: repo.path,
    githubFetch,
    githubApp: { clientId: 'Iv1.test', clientSecret: 'shh', slug: 'agent-desk' },
    publicUrl: 'https://desk.example',
  })
  expect((await t.json(t.get('/auth/github'))).web).toBe(true)

  const left = await t.post('/auth/github/authorize', { returnTo: '#/settings/github' })
  expect(left.status).toBe(200)
  const { url } = (await left.json()) as { url: string }
  const sent = new URL(url)
  expect(sent.searchParams.get('redirect_uri')).toBe('https://desk.example/auth/github/callback')
  const cookie = (left.headers.getSetCookie?.() ?? []).find((value) => value.startsWith('agent_desk_github_state='))
  expect(cookie).toContain('HttpOnly')
  expect(cookie).toContain('Path=/auth/github')
  expect(cookie).toContain('SameSite=Lax')
  const nonce = (cookie as string).split(';')[0]

  const back = (query: string, withNonce: boolean) =>
    t.desk.app.request(
      `/auth/github/callback?${query}`,
      { headers: withNonce ? { cookie: nonce } : {} },
      { requestIP: () => ({ address: '127.0.0.1' }) },
    )

  // Without the browser's cookie (a link sent by someone else), GitHub's code is not even exchanged.
  const forged = await back(`code=abc&state=${sent.searchParams.get('state')}`, false)
  expect(forged.status).toBe(302)
  expect(forged.headers.get('location')).toStartWith('/?github=error')
  expect(calls.some((call) => call.includes('access_token'))).toBe(false)

  // Started again, and finished in the browser that started it.
  const again = await t.post('/auth/github/authorize', { returnTo: '#/settings/github' })
  const state = new URL(((await again.json()) as { url: string }).url).searchParams.get('state')
  const ownNonce = (again.headers.getSetCookie?.() ?? [])
    .find((value) => value.startsWith('agent_desk_github_state='))!
    .split(';')[0]
  const finished = await t.desk.app.request(
    `/auth/github/callback?code=abc&state=${state}`,
    { headers: { cookie: ownNonce } },
    { requestIP: () => ({ address: '127.0.0.1' }) },
  )
  expect(finished.status).toBe(302)
  expect(finished.headers.get('location')).toBe('/?github=linked#/settings/github')
  expect(await t.json(t.get('/auth/github'))).toMatchObject({ linked: true, login: 'octo', installations: 1 })
})

test('without the App’s secret, one-tap Connect is refused and the code is the way', async () => {
  await t.close()
  t = await openTestDesk({
    workspace: repo.path,
    githubFetch,
    githubApp: { clientId: 'Iv1.test', clientSecret: null, slug: null },
  })
  expect(await t.json(t.get('/auth/github'))).toMatchObject({ available: true, web: false })
  const refused = await t.json(t.post('/auth/github/authorize', { returnTo: '#/settings/github' }), 409)
  expect(refused.error).toContain('use a code instead')
})

/** Links the desk's account to GitHub with the code flow, against `answer`'s GitHub. */
async function linkAccount() {
  await t.json(t.post('/auth/github/device', {}))
  const linked = await t.json(t.post('/auth/github/device/poll', {}))
  expect(linked.status).toBe('linked')
}

test('the App not installed on a repository: its PRs say so, with where to install it; Repositories lists them', async () => {
  await t.close()
  t = await openTestDesk({
    workspace: repo.path,
    githubFetch,
    githubApp: { clientId: 'Iv1.test', clientSecret: null, slug: 'agent-desk' },
  })
  repo.git('checkout', '-q', 'main')
  // A second project, in a repository of an owner the App is installed on, but not on this repository.
  const docs = makeRepo()
  docs.git('remote', 'add', 'origin', 'https://github.com/octo/docs.git')
  await t.addProject('docs', docs.path)

  const routes: Record<string, unknown> = {
    '/login/device/code': {
      device_code: 'd',
      user_code: 'ABCD-1234',
      verification_uri: 'https://github.com/login/device',
      expires_in: 900,
      interval: 5,
    },
    '/login/oauth/access_token': { access_token: 'ghu_account', expires_in: 28800 },
    '/user': { id: 7, login: 'octo', avatar_url: null },
    '/user/installations?per_page=1': { total_count: 1 },
    // Installed on octo, on chosen repositories only: octo/app, not octo/docs; nothing on acme.
    '/user/installations?per_page=100': {
      installations: [
        {
          id: 5,
          html_url: 'https://github.com/settings/installations/5',
          repository_selection: 'selected',
          account: { login: 'octo' },
        },
      ],
    },
    '/user/installations/5/repositories?per_page=100&page=1': { repositories: [{ full_name: 'octo/app' }] },
  }
  answer = (path) =>
    path in routes ? Response.json(routes[path]) : Response.json({ message: 'Not Found' }, { status: 404 })
  await linkAccount()

  // The chat made a PR in acme/app (origin), which GitHub will not show: the App is not on acme.
  const session = await t.newSession()
  ranCommand(session.id, 'gh pr create --fill', 'https://github.com/acme/app/pull/62\n')
  const body = await t.json(t.get(`/api/sessions/${session.id}/pull-requests`))
  expect(body.pullRequests).toEqual([
    {
      repo: 'acme/app',
      number: 62,
      url: 'https://github.com/acme/app/pull/62',
      source: 'created',
      summary: null,
      blocked: { reason: 'not-installed', installUrl: 'https://github.com/apps/agent-desk/installations/new' },
    },
  ])

  // Settings → GitHub → Repositories: not installed first, each with where to fix it.
  const repos = await t.json(t.get('/api/github/repos'))
  expect(repos.repos).toEqual([
    {
      repo: 'acme/app',
      projects: [expect.any(String)],
      installed: false,
      installUrl: 'https://github.com/apps/agent-desk/installations/new',
    },
    {
      repo: 'octo/docs',
      projects: ['docs'],
      installed: false,
      installUrl: 'https://github.com/settings/installations/5',
    },
  ])

  // Installed on octo/docs now (back from GitHub): `fresh` asks again.
  routes['/user/installations/5/repositories?per_page=100&page=1'] = {
    repositories: [{ full_name: 'octo/app' }, { full_name: 'octo/docs' }],
  }
  const after = await t.json(t.get('/api/github/repos?fresh=1'))
  expect(after.repos.find((item: { repo: string }) => item.repo === 'octo/docs').installed).toBe(true)
  docs.remove()
})

test('with a pasted token instead of the account, nothing is said about installing', async () => {
  await connect()
  const repos = await t.json(t.get('/api/github/repos'))
  expect(repos).toEqual({ repos: null })
  const session = await t.newSession()
  repo.git('checkout', '-q', 'main')
  ranCommand(session.id, 'gh pr create --fill', 'https://github.com/acme/app/pull/62\n')
  answer = () => Response.json({ message: 'Not Found' }, { status: 404 })
  const body = await t.json(t.get(`/api/sessions/${session.id}/pull-requests?fresh=1`))
  expect(body.pullRequests[0].summary).toBeNull()
  expect(body.pullRequests[0].blocked).toBeUndefined()
})
