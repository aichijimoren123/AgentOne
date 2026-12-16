import { afterEach, beforeEach, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import {
  findInToolCall,
  hiddenNumbers,
  linkPullRequest,
  listSessionLinks,
  parsePullRequestRef,
  recordBranchPullRequest,
  resolvePushedBranch,
  scanSession,
  unlinkPullRequest,
} from './session-links.ts'

/*
 * Which pull requests a chat made, read from its transcript (docs/plan/github.md). The commands and outputs below
 * are shaped like real ones from chats that opened pull requests.
 */

const bash = (command: string) => JSON.stringify({ command })

test('gh pr create counts its URL; the same URL elsewhere does not', () => {
  expect(
    findInToolCall(
      bash(
        'cd ~/w && git push -q -u origin fix/composer-padding; gh pr create --base main --title "x" --body-file b.md',
      ),
      'https://github.com/acme/app/pull/66\n',
    ),
  ).toEqual([{ repo: 'acme/app', number: 66, head: null, source: 'created' }])

  // A PR that already existed: gh prints the URL after the error, still alone on its line.
  expect(
    findInToolCall(
      bash('gh pr create --fill'),
      'a pull request for branch "fix/x" into branch "main" already exists:\nhttps://github.com/acme/app/pull/9\n',
    ),
  ).toEqual([{ repo: 'acme/app', number: 9, head: null, source: 'created' }])

  // Looking at pull requests is not making one.
  expect(findInToolCall(bash('gh pr view 57 --json url'), 'https://github.com/acme/app/pull/57\n')).toEqual([])
  // A query whose output happens to contain PR URLs (with text around them) is not either, whatever it mentions.
  expect(
    findInToolCall(
      bash(`sqlite3 db "select * from messages where tool_input like '%pr create%'"`),
      'sess_1|bash|github.com/acme/app/pull/66 created\n',
    ),
  ).toEqual([])
  expect(findInToolCall(null, 'https://github.com/acme/app/pull/1\n')).toEqual([])
  expect(findInToolCall('not json', 'https://github.com/acme/app/pull/1\n')).toEqual([])
})

test('git push counts the branch GitHub offers to open a PR for', () => {
  const output = [
    'remote: ',
    "remote: Create a pull request for 'fix/composer-dark-tokens' on GitHub by visiting:",
    'remote:      https://github.com/acme/app/pull/new/fix/composer-dark-tokens',
    'remote: ',
    ' * [new branch]      fix/composer-dark-tokens -> fix/composer-dark-tokens',
  ].join('\n')
  expect(findInToolCall(bash('git push -u origin fix/composer-dark-tokens 2>&1 | tail -5'), output)).toEqual([
    { repo: 'acme/app', number: null, head: 'fix/composer-dark-tokens', source: 'pushed' },
  ])
  expect(findInToolCall(bash('git -C ~/w push origin HEAD'), output)).toHaveLength(1)
  // The same lines printed by something else (a cat of a log) are not a push.
  expect(findInToolCall(bash('cat push.log'), output)).toEqual([])
})

let db: Database

beforeEach(() => {
  db = new Database(':memory:')
  db.exec(`
    CREATE TABLE messages (id TEXT PRIMARY KEY, session_id TEXT, role TEXT, content TEXT, tool_input TEXT,
      display_order INTEGER DEFAULT 0, item_order INTEGER DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE session_pull_requests (session_id TEXT NOT NULL, repo TEXT NOT NULL, number INTEGER, head TEXT,
      source TEXT NOT NULL, message_id TEXT, hidden INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
    CREATE UNIQUE INDEX a ON session_pull_requests(session_id, repo, number) WHERE number IS NOT NULL;
    CREATE UNIQUE INDEX b ON session_pull_requests(session_id, repo, head) WHERE number IS NULL;
  `)
})

afterEach(() => db.close())

let order = 0
function tool(session: string, command: string, output: string) {
  order++
  db.query(
    `INSERT INTO messages (id, session_id, role, content, tool_input, display_order, created_at)
     VALUES (?, ?, 'tool', ?, ?, ?, ?)`,
  ).run(`m${order}`, session, output, bash(command), order, 1000 + order)
}

test('a scan records what the chat made, in transcript order, once', () => {
  tool('s1', 'gh pr create --fill', 'https://github.com/acme/app/pull/63\n')
  tool('s1', 'git push -u origin fix/dark', 'remote:      https://github.com/acme/app/pull/new/fix/dark\n')
  tool('s1', 'gh pr view 57', 'https://github.com/acme/app/pull/57\n')
  tool('s1', 'gh pr create --fill', 'https://github.com/acme/app/pull/66\n')
  tool('s2', 'gh pr create --fill', 'https://github.com/acme/app/pull/70\n')

  scanSession(db, 's1')
  scanSession(db, 's1')
  const links = listSessionLinks(db, 's1')
  expect(links.map((link) => [link.number, link.head, link.source])).toEqual([
    [63, null, 'created'],
    [null, 'fix/dark', 'pushed'],
    [66, null, 'created'],
  ])
  // When the command ran, not when it was read; a second scan changes nothing.
  expect(links[0].createdAt).toBe(1000 + order - 4)
})

test('a pushed branch takes its PR number; one already linked by number is not listed twice', () => {
  tool('s1', 'git push -u origin fix/a', 'remote:      https://github.com/acme/app/pull/new/fix/a\n')
  tool('s1', 'git push -u origin fix/b', 'remote:      https://github.com/acme/app/pull/new/fix/b\n')
  tool('s1', 'gh pr create --fill', 'https://github.com/acme/app/pull/12\n')
  scanSession(db, 's1')
  resolvePushedBranch(db, 's1', 'acme/app', 'fix/a', 11)
  resolvePushedBranch(db, 's1', 'acme/app', 'fix/b', 12)
  expect(listSessionLinks(db, 's1').map((link) => [link.number, link.head, link.source])).toEqual([
    [11, 'fix/a', 'pushed'],
    [12, null, 'created'],
  ])
  // A later scan does not bring the pushed branch back as unresolved.
  scanSession(db, 's1')
  expect(listSessionLinks(db, 's1').filter((link) => link.number === null)).toEqual([])
})

test('linked by hand, removed by hand, and removed stays removed', () => {
  tool('s1', 'gh pr create --fill', 'https://github.com/acme/app/pull/63\n')
  scanSession(db, 's1')
  linkPullRequest(db, 's1', 'acme/other', 5, 1_000_000)
  recordBranchPullRequest(db, 's1', 'acme/app', 80, 'feat/x', 2_000_000)
  expect(listSessionLinks(db, 's1').map((link) => `${link.repo}#${link.number}:${link.source}`)).toEqual([
    'acme/app#63:created',
    'acme/other#5:manual',
    'acme/app#80:branch',
  ])

  unlinkPullRequest(db, 's1', 'acme/app', 63)
  scanSession(db, 's1')
  expect(listSessionLinks(db, 's1').map((link) => link.number)).toEqual([5, 80])
  // A PR only on the checked-out branch, removed before it was recorded, is not recorded again.
  unlinkPullRequest(db, 's1', 'acme/app', 99)
  recordBranchPullRequest(db, 's1', 'acme/app', 99, 'feat/y', 3_000_000)
  expect(listSessionLinks(db, 's1').map((link) => link.number)).toEqual([5, 80])
  expect([...hiddenNumbers(db, 's1')].sort()).toEqual(['acme/app#63', 'acme/app#99'])

  // Linking it again shows it again, where it was.
  linkPullRequest(db, 's1', 'acme/app', 63, 4_000_000)
  expect(listSessionLinks(db, 's1').map((link) => link.number)).toEqual([63, 5, 80])
})

test('a pasted reference: a URL, owner/repo#n, or a number in the chat’s repository', () => {
  expect(parsePullRequestRef('https://github.com/acme/app/pull/12/files', null)).toEqual({
    repo: 'acme/app',
    number: 12,
  })
  expect(parsePullRequestRef(' acme/app#7 ', null)).toEqual({ repo: 'acme/app', number: 7 })
  expect(parsePullRequestRef('#7', 'acme/app')).toEqual({ repo: 'acme/app', number: 7 })
  expect(parsePullRequestRef('7', null)).toBeNull()
  expect(parsePullRequestRef('https://gitlab.com/acme/app/-/merge_requests/3', 'acme/app')).toBeNull()
})
