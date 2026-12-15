import { expect, test } from 'bun:test'
import { GitHubAuthError, createGitHubApi, lastPage, type GitHubFetch } from './github-api.ts'
import { filesOf, findPullRequest, readPullRequest, readPullRequestFiles } from './pull-requests.ts'
import { parseGitHubRemote, type RepoRemotes } from './repo.ts'

/**
 * A GitHub API that answers from a table keyed by path and query (without `page`), one array per page, and
 * records what it was asked. Pages beyond the first are named in a `Link` header, the way GitHub does it.
 */
function fakeGitHub(routes: Record<string, unknown>, options: { status?: number } = {}) {
  const calls: string[] = []
  const fetcher: GitHubFetch = async (input, init) => {
    const url = new URL(input)
    calls.push(`${url.pathname}${url.search}`)
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer test-token')
    if (options.status) return Response.json({ message: 'Bad credentials' }, { status: options.status })
    const page = Number(url.searchParams.get('page') ?? '1')
    url.searchParams.delete('page')
    const key = `${url.pathname}${url.search}`
    if (!(key in routes)) return Response.json({ message: 'Not Found' }, { status: 404 })
    const value = routes[key]
    if (!(value instanceof Pages)) return Response.json(value)
    const headers = new Headers()
    if (value.pages.length > 1) {
      const last = new URL(input)
      last.searchParams.set('page', String(value.pages.length))
      headers.set('link', `<${last}>; rel="last"`)
    }
    return Response.json(value.pages[page - 1] ?? [], { headers })
  }
  return { api: createGitHubApi('test-token', fetcher), calls }
}

class Pages {
  constructor(readonly pages: unknown[][]) {}
}

const remotes: RepoRemotes = { origin: { owner: 'acme', name: 'app' }, upstream: null }

const MERGED = {
  number: 57,
  title: 'Vendor pstack 0.15.51 skills',
  html_url: 'https://github.com/acme/app/pull/57',
  state: 'closed',
  merged_at: '2026-12-14T07:51:52Z',
  draft: false,
  head: { ref: 'cursor/vendor-pstack-skills-31cd' },
  base: { ref: 'main' },
}

const PULLS = '/repos/acme/app/pulls?state=all&per_page=20&head=acme%3Acursor%2Fvendor-pstack-skills-31cd'

test('a branch finds its pull request, merged ones included', async () => {
  const gh = fakeGitHub({ [PULLS]: [MERGED] })
  const found = await findPullRequest(gh.api, remotes, 'cursor/vendor-pstack-skills-31cd')
  expect(found).toEqual({
    number: 57,
    title: 'Vendor pstack 0.15.51 skills',
    url: 'https://github.com/acme/app/pull/57',
    state: 'merged',
    draft: false,
    headRefName: 'cursor/vendor-pstack-skills-31cd',
    baseRefName: 'main',
    repo: 'acme/app',
  })
  expect(gh.calls).toEqual([PULLS])
})

test('a branch with no pull request has none; a refused token says so', async () => {
  const none = fakeGitHub({ '/repos/acme/app/pulls?state=all&per_page=20&head=acme%3Atopic': [] })
  expect(await findPullRequest(none.api, remotes, 'topic')).toBeNull()

  const refused = fakeGitHub({}, { status: 401 })
  await expect(findPullRequest(refused.api, remotes, 'topic')).rejects.toBeInstanceOf(GitHubAuthError)
})

test('the detail reads authors, times, commits, and the conversation in order', async () => {
  const gh = fakeGitHub({
    '/repos/acme/app/pulls/57': {
      ...MERGED,
      body: '<!-- BOT_BEGIN -->\n## Summary\n\nVendors the skills.\n<!-- BOT_END -->\n',
      additions: 19791,
      deletions: 0,
      changed_files: 300,
      user: { login: 'octo', avatar_url: 'https://avatars.example/octo' },
      created_at: '2026-12-14T03:27:04Z',
      merged_by: { login: 'octo', avatar_url: null },
      closed_at: '2026-12-14T07:51:52Z',
    },
    '/repos/acme/app/pulls/57/commits?per_page=100': [
      {
        sha: 'f2cbad6e9c67',
        commit: {
          message: 'chore: vendor skills\n\nCopy the skills.',
          author: { name: 'Bot', date: '2026-12-14T03:26:39Z' },
        },
        author: { login: 'bot', avatar_url: 'https://avatars.example/bot' },
      },
    ],
    '/repos/acme/app/issues/57/comments?per_page=100': [
      { id: 1, user: { login: 'reviewer' }, body: 'Looks good', created_at: '2026-12-14T05:00:00Z' },
    ],
    '/repos/acme/app/pulls/57/reviews?per_page=100': [
      { id: 1, user: { login: 'lead' }, body: '', state: 'APPROVED', submitted_at: '2026-12-14T06:00:00Z' },
      // Empty and only "commented": the wrapper of inline comments, nothing to show.
      { id: 2, user: { login: 'lead' }, body: '', state: 'COMMENTED', submitted_at: '2026-12-14T04:00:00Z' },
      { id: 3, user: { login: 'lead' }, body: 'One nit', state: 'COMMENTED', submitted_at: '2026-12-14T04:30:00Z' },
    ],
  })
  const detail = await readPullRequest(gh.api, remotes.origin, 57)
  expect(detail.state).toBe('merged')
  expect(detail.body).toBe('## Summary\n\nVendors the skills.')
  expect(detail.changedFiles).toBe(300)
  expect(detail.author).toEqual({ login: 'octo', avatarUrl: 'https://avatars.example/octo' })
  expect(detail.mergedBy).toEqual({ login: 'octo', avatarUrl: null })
  expect(detail.mergedAt).toBe(Date.parse('2026-12-14T07:51:52Z'))
  expect(detail.commits).toEqual([
    {
      oid: 'f2cbad6e9c67',
      headline: 'chore: vendor skills',
      body: 'Copy the skills.',
      authoredAt: Date.parse('2026-12-14T03:26:39Z'),
      author: { login: 'bot', avatarUrl: 'https://avatars.example/bot' },
    },
  ])
  expect(detail.discussion.map((item) => [item.id, item.kind, item.reviewState])).toEqual([
    ['review-3', 'review', 'commented'],
    ['comment-1', 'comment', undefined],
    ['review-1', 'review', 'approved'],
  ])
})

test('an open pull request has no merge or close time', async () => {
  const gh = fakeGitHub({
    '/repos/acme/app/pulls/3': { ...MERGED, number: 3, state: 'open', draft: true, merged_at: null, closed_at: null },
    '/repos/acme/app/pulls/3/commits?per_page=100': [
      // A commit whose email is not linked to a GitHub account keeps the name git recorded.
      { sha: 'abc', commit: { message: 'wip', author: { name: 'Pat', date: '2026-12-14T03:26:39Z' } }, author: null },
    ],
  })
  const detail = await readPullRequest(gh.api, remotes.origin, 3)
  expect(detail.state).toBe('open')
  expect(detail.draft).toBe(true)
  expect(detail.mergedAt).toBeNull()
  expect(detail.closedAt).toBeNull()
  expect(detail.discussion).toEqual([])
  expect(detail.commits[0].author).toEqual({ login: 'Pat', avatarUrl: null })
})

test('files come from the REST API, every page, with their status and patch', async () => {
  const page1 = Array.from({ length: 100 }, (_, index) => ({
    filename: `skills/${index}.md`,
    status: 'added',
    additions: 1,
    deletions: 0,
    patch: '@@ -0,0 +1 @@\n+x',
  }))
  const page2 = [
    {
      filename: 'new.ts',
      previous_filename: 'old.ts',
      status: 'renamed',
      additions: 1,
      deletions: 1,
      patch: undefined,
    },
    { filename: 'gone.png', status: 'removed', additions: 0, deletions: 0 },
  ]
  const gh = fakeGitHub({ '/repos/acme/app/pulls/57/files?per_page=100': new Pages([page1, page2]) })
  const files = await readPullRequestFiles(gh.api, remotes.origin, 57)
  expect(files.truncated).toBe(false)
  expect(files.files).toHaveLength(102)
  expect(files.files[0]).toEqual({
    path: 'skills/0.md',
    status: 'added',
    additions: 1,
    deletions: 0,
    patch: '@@ -0,0 +1 @@\n+x',
  })
  expect(files.files.slice(100)).toEqual([
    { path: 'new.ts', oldPath: 'old.ts', status: 'renamed', additions: 1, deletions: 1, patch: null },
    { path: 'gone.png', status: 'deleted', additions: 0, deletions: 0, patch: null },
  ])
  expect(gh.calls).toEqual([
    '/repos/acme/app/pulls/57/files?per_page=100',
    '/repos/acme/app/pulls/57/files?per_page=100&page=2',
  ])
})

test('past the patch budget the remaining files keep their counts but lose their diffs', () => {
  const big = 'x'.repeat(4 * 1024 * 1024)
  const files = filesOf(
    ['a', 'b', 'c'].map((name) => ({ filename: name, status: 'modified', additions: 1, deletions: 0, patch: big })),
  )
  expect(files.truncated).toBe(true)
  expect(files.files.map((file) => file.patch !== null)).toEqual([true, false, false])
  expect(files.files.map((file) => file.additions)).toEqual([1, 1, 1])
})

test('a fork looks in upstream first, with the head on its own owner', async () => {
  const fork: RepoRemotes = { origin: { owner: 'me', name: 'app' }, upstream: { owner: 'acme', name: 'app' } }
  const gh = fakeGitHub({
    '/repos/acme/app/pulls?state=all&per_page=20&head=me%3Afix': [
      { ...MERGED, number: 9, state: 'closed', merged_at: null },
      { ...MERGED, number: 12, state: 'open', merged_at: null },
    ],
  })
  const found = await findPullRequest(gh.api, fork, 'fix')
  // An open one wins over an older closed one.
  expect(found).toMatchObject({ number: 12, state: 'open', repo: 'acme/app' })
  expect(gh.calls).toHaveLength(1)
})

test('remotes on github.com parse in every form; others are not GitHub', () => {
  expect(parseGitHubRemote('git@github.com:acme/app.git')).toEqual({ owner: 'acme', name: 'app' })
  expect(parseGitHubRemote('https://github.com/acme/app')).toEqual({ owner: 'acme', name: 'app' })
  expect(parseGitHubRemote('https://x-access-token:abc@github.com/acme/app.git')).toEqual({
    owner: 'acme',
    name: 'app',
  })
  expect(parseGitHubRemote('ssh://git@github.com/acme/my.app.git')).toEqual({ owner: 'acme', name: 'my.app' })
  expect(parseGitHubRemote('git@gitlab.com:acme/app.git')).toBeNull()
  expect(parseGitHubRemote('/srv/git/app.git')).toBeNull()
  expect(lastPage('<https://api.github.com/x?page=2>; rel="next", <https://api.github.com/x?page=7>; rel="last"')).toBe(
    7,
  )
  expect(lastPage(null)).toBeNull()
})
