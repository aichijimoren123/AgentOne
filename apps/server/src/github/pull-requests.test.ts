import { expect, test } from 'bun:test'
import {
  GhUnavailableError,
  filesOf,
  findPullRequest,
  readPullRequest,
  readPullRequestFiles,
  type GhResult,
  type GhRunner,
} from './pull-requests.ts'

/** A `gh` that answers from a table keyed by its arguments, and records what it was asked. */
function fakeGh(answers: Record<string, GhResult>) {
  const calls: { args: string[]; cwd: string }[] = []
  const run: GhRunner = async (args, cwd) => {
    calls.push({ args, cwd })
    const key = args.slice(0, 3).join(' ')
    return answers[key] ?? { ok: false, stdout: '', stderr: `no answer for ${key}` }
  }
  return { run, calls }
}

const ok = (value: unknown): GhResult => ({ ok: true, stdout: JSON.stringify(value), stderr: '' })

const MERGED = {
  number: 57,
  title: 'Vendor pstack 0.15.51 skills',
  url: 'https://github.com/acme/app/pull/57',
  state: 'MERGED',
  isDraft: false,
  headRefName: 'cursor/vendor-pstack-skills-31cd',
  baseRefName: 'main',
}

test('a branch finds its pull request, merged ones included', async () => {
  const gh = fakeGh({ 'pr view cursor/vendor-pstack-skills-31cd': ok(MERGED) })
  const found = await findPullRequest(gh.run, '/repo', 'cursor/vendor-pstack-skills-31cd')
  expect(found).toEqual({
    number: 57,
    title: 'Vendor pstack 0.15.51 skills',
    url: 'https://github.com/acme/app/pull/57',
    state: 'merged',
    draft: false,
    headRefName: 'cursor/vendor-pstack-skills-31cd',
    baseRefName: 'main',
  })
  expect(gh.calls[0]).toEqual({
    args: ['pr', 'view', 'cursor/vendor-pstack-skills-31cd', '--json', expect.any(String)],
    cwd: '/repo',
  })
})

test('a branch with no pull request has none; a gh that is not signed in says so', async () => {
  const none = fakeGh({
    'pr view topic': { ok: false, stdout: '', stderr: 'no pull requests found for branch "topic"' },
  })
  expect(await findPullRequest(none.run, '/repo', 'topic')).toBeNull()

  const signedOut = fakeGh({
    'pr view topic': { ok: false, stdout: '', stderr: 'To get started with GitHub CLI, please run:  gh auth login' },
  })
  await expect(findPullRequest(signedOut.run, '/repo', 'topic')).rejects.toBeInstanceOf(GhUnavailableError)
})

test('the detail reads authors, times, commits, and the conversation in order', async () => {
  const gh = fakeGh({
    'pr view 57': ok({
      ...MERGED,
      body: '<!-- BOT_BEGIN -->\n## Summary\n\nVendors the skills.\n<!-- BOT_END -->\n',
      additions: 19791,
      deletions: 0,
      changedFiles: 300,
      author: { login: 'octo', name: 'Octo Cat' },
      createdAt: '2026-12-14T03:27:04Z',
      mergedAt: '2026-12-14T07:51:52Z',
      mergedBy: { login: 'octo', name: '' },
      closedAt: '2026-12-14T07:51:52Z',
      commits: [
        {
          oid: 'f2cbad6e9c67',
          messageHeadline: 'chore: vendor skills',
          messageBody: 'Copy the skills.',
          authoredDate: '2026-12-14T03:26:39Z',
          authors: [{ login: 'bot', name: 'Bot' }],
        },
      ],
      comments: [{ id: 'c1', author: { login: 'reviewer' }, body: 'Looks good', createdAt: '2026-12-14T05:00:00Z' }],
      reviews: [
        { id: 'r1', author: { login: 'lead' }, body: '', state: 'APPROVED', submittedAt: '2026-12-14T06:00:00Z' },
        // Empty and only "commented": the wrapper of inline comments, nothing to show.
        { id: 'r2', author: { login: 'lead' }, body: '', state: 'COMMENTED', submittedAt: '2026-12-14T04:00:00Z' },
        {
          id: 'r3',
          author: { login: 'lead' },
          body: 'One nit',
          state: 'COMMENTED',
          submittedAt: '2026-12-14T04:30:00Z',
        },
      ],
    }),
  })
  const detail = await readPullRequest(gh.run, '/repo', 57)
  expect(detail.state).toBe('merged')
  expect(detail.body).toBe('## Summary\n\nVendors the skills.')
  expect(detail.changedFiles).toBe(300)
  expect(detail.author).toEqual({ login: 'octo', name: 'Octo Cat' })
  expect(detail.mergedBy).toEqual({ login: 'octo', name: null })
  expect(detail.mergedAt).toBe(Date.parse('2026-12-14T07:51:52Z'))
  expect(detail.commits).toEqual([
    {
      oid: 'f2cbad6e9c67',
      headline: 'chore: vendor skills',
      body: 'Copy the skills.',
      authoredAt: Date.parse('2026-12-14T03:26:39Z'),
      author: { login: 'bot', name: 'Bot' },
    },
  ])
  expect(detail.discussion.map((item) => [item.id, item.kind, item.reviewState])).toEqual([
    ['r3', 'review', 'commented'],
    ['c1', 'comment', undefined],
    ['r1', 'review', 'approved'],
  ])
})

test('an open pull request has no merge or close time', async () => {
  const gh = fakeGh({
    'pr view 3': ok({ ...MERGED, number: 3, state: 'OPEN', isDraft: true, mergedAt: null, closedAt: null }),
  })
  const detail = await readPullRequest(gh.run, '/repo', 3)
  expect(detail.state).toBe('open')
  expect(detail.draft).toBe(true)
  expect(detail.mergedAt).toBeNull()
  expect(detail.closedAt).toBeNull()
  expect(detail.discussion).toEqual([])
})

test('files come from the REST API, every page, with their status and patch', async () => {
  const lines = [
    { filename: '.agents/pstack-LICENSE', status: 'added', additions: 21, deletions: 0, patch: '@@ -0,0 +1 @@\n+MIT' },
    { filename: 'new.ts', previous_filename: 'old.ts', status: 'renamed', additions: 1, deletions: 1, patch: null },
    { filename: 'gone.png', status: 'removed', additions: 0, deletions: 0 },
  ]
  const gh = fakeGh({
    [`api repos/{owner}/{repo}/pulls/57/files?per_page=100 --paginate`]: {
      ok: true,
      stdout: lines.map((line) => JSON.stringify(line)).join('\n') + '\n',
      stderr: '',
    },
  })
  const files = await readPullRequestFiles(gh.run, '/repo', 57)
  expect(files).toEqual({
    truncated: false,
    files: [
      { path: '.agents/pstack-LICENSE', status: 'added', additions: 21, deletions: 0, patch: '@@ -0,0 +1 @@\n+MIT' },
      { path: 'new.ts', oldPath: 'old.ts', status: 'renamed', additions: 1, deletions: 1, patch: null },
      { path: 'gone.png', status: 'deleted', additions: 0, deletions: 0, patch: null },
    ],
  })
})

test('past the patch budget the remaining files keep their counts but lose their diffs', () => {
  const big = 'x'.repeat(4 * 1024 * 1024)
  const stdout = ['a', 'b', 'c']
    .map((name) => JSON.stringify({ filename: name, status: 'modified', additions: 1, deletions: 0, patch: big }))
    .join('\n')
  const files = filesOf(stdout)
  expect(files.truncated).toBe(true)
  expect(files.files.map((file) => file.patch !== null)).toEqual([true, false, false])
  expect(files.files.map((file) => file.additions)).toEqual([1, 1, 1])
})
