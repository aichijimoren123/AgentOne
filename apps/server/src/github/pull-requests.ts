import type { ChangeStatus } from '../changes/git-changes.ts'

/**
 * A chat's pull request on GitHub, read with the machine's `gh` command line (docs/plan/desk-gaps.md D18).
 * Read-only: the desk never creates, comments on, or merges a pull request here. `gh` must be installed and
 * signed in; when it is not, or the branch has no pull request, the chat simply has none.
 */

export type PullRequestState = 'open' | 'closed' | 'merged'

export type GitHubUser = { login: string; name: string | null }

/** Enough to show the chat's View PR button and the page's header before the rest loads. */
export type PullRequestSummary = {
  number: number
  title: string
  url: string
  state: PullRequestState
  draft: boolean
  headRefName: string
  baseRefName: string
}

export type PullRequestCommit = {
  oid: string
  headline: string
  body: string
  /** Milliseconds since the epoch. */
  authoredAt: number
  author: GitHubUser | null
}

/** A conversation comment or a review, in the order they were written. */
export type PullRequestComment = {
  id: string
  kind: 'comment' | 'review'
  author: GitHubUser | null
  body: string
  createdAt: number
  /** A review's verdict. */
  reviewState?: 'approved' | 'changes_requested' | 'commented' | 'dismissed'
}

export type PullRequestDetail = PullRequestSummary & {
  /** Markdown, with HTML comments taken out. */
  body: string
  additions: number
  deletions: number
  changedFiles: number
  author: GitHubUser | null
  createdAt: number
  mergedAt: number | null
  mergedBy: GitHubUser | null
  closedAt: number | null
  commits: PullRequestCommit[]
  discussion: PullRequestComment[]
}

export type PullRequestFile = {
  path: string
  oldPath?: string
  status: ChangeStatus
  additions: number
  deletions: number
  /** GitHub's hunks for the file (no `diff --git` header); null for a binary file or one too large to show. */
  patch: string | null
}

export type PullRequestFiles = { files: PullRequestFile[]; truncated: boolean }

export type GhResult = { ok: boolean; stdout: string; stderr: string }
/** Runs `gh <args>` in `cwd`. Tests pass a fake. */
export type GhRunner = (args: string[], cwd: string) => Promise<GhResult>

/** `gh` is missing or not signed in: the chat cannot show pull requests on this machine. */
export class GhUnavailableError extends Error {}

const GH_TIMEOUT_MS = 30_000
/** Past this much patch text the rest of the files come without their diffs. */
const MAX_PATCH_BYTES = 6 * 1024 * 1024

export const runGh: GhRunner = async (args, cwd) => {
  try {
    const child = Bun.spawn(['gh', ...args], {
      cwd,
      stdout: 'pipe',
      stderr: 'pipe',
      timeout: GH_TIMEOUT_MS,
      // No prompts, colors, or update checks: the output is parsed.
      env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1', NO_COLOR: '1', CLICOLOR: '0' },
    })
    const [stdout, stderr, exitCode] = await Promise.all([
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
      child.exited,
    ])
    return { ok: exitCode === 0, stdout, stderr }
  } catch (error) {
    // Bun throws when the executable is not on PATH.
    throw new GhUnavailableError(`GitHub CLI (gh) is not available: ${error instanceof Error ? error.message : error}`)
  }
}

const SUMMARY_FIELDS = 'number,title,url,state,isDraft,headRefName,baseRefName'
const DETAIL_FIELDS = `${SUMMARY_FIELDS},body,additions,deletions,changedFiles,author,createdAt,mergedAt,mergedBy,closedAt,commits,comments,reviews`

/**
 * The pull request whose head is `branch`, open or not (`gh pr view <branch>` prefers an open one).
 * Null when there is none; throws `GhUnavailableError` when `gh` cannot answer at all.
 */
export async function findPullRequest(run: GhRunner, cwd: string, branch: string): Promise<PullRequestSummary | null> {
  const result = await run(['pr', 'view', branch, '--json', SUMMARY_FIELDS], cwd)
  if (!result.ok) {
    if (unavailable(result.stderr)) throw new GhUnavailableError(result.stderr.trim())
    return null
  }
  return summaryOf(parseJson(result.stdout))
}

export async function readPullRequest(run: GhRunner, cwd: string, number: number): Promise<PullRequestDetail> {
  const result = await run(['pr', 'view', String(number), '--json', DETAIL_FIELDS], cwd)
  if (!result.ok) throw ghError(result, `Could not read pull request #${number}.`)
  return detailOf(parseJson(result.stdout))
}

/**
 * Every file of the pull request with its diff, from the REST API (up to GitHub's 3,000), one JSON object a
 * line. `gh pr view --json files` stops at 100 files and has no diffs.
 */
export async function readPullRequestFiles(run: GhRunner, cwd: string, number: number): Promise<PullRequestFiles> {
  const result = await run(
    [
      'api',
      `repos/{owner}/{repo}/pulls/${number}/files?per_page=100`,
      '--paginate',
      '--jq',
      '.[] | {filename, previous_filename, status, additions, deletions, patch}',
    ],
    cwd,
  )
  if (!result.ok) throw ghError(result, `Could not read the files of pull request #${number}.`)
  return filesOf(result.stdout)
}

export function filesOf(stdout: string): PullRequestFiles {
  const files: PullRequestFile[] = []
  let bytes = 0
  let truncated = false
  for (const line of stdout.split('\n')) {
    if (!line.trim()) continue
    const raw = parseJson(line) as Record<string, unknown>
    let patch = typeof raw.patch === 'string' ? raw.patch : null
    if (patch) {
      bytes += patch.length
      if (bytes > MAX_PATCH_BYTES) {
        patch = null
        truncated = true
      }
    }
    const oldPath = typeof raw.previous_filename === 'string' ? raw.previous_filename : undefined
    files.push({
      path: String(raw.filename ?? ''),
      ...(oldPath ? { oldPath } : {}),
      status: fileStatus(raw.status),
      additions: num(raw.additions),
      deletions: num(raw.deletions),
      patch,
    })
  }
  return { files, truncated }
}

function fileStatus(value: unknown): ChangeStatus {
  if (value === 'added') return 'added'
  if (value === 'removed') return 'deleted'
  if (value === 'renamed') return 'renamed'
  return 'modified'
}

export function summaryOf(raw: unknown): PullRequestSummary {
  const data = (raw ?? {}) as Record<string, unknown>
  return {
    number: num(data.number),
    title: String(data.title ?? ''),
    url: String(data.url ?? ''),
    state: data.state === 'MERGED' ? 'merged' : data.state === 'CLOSED' ? 'closed' : 'open',
    draft: data.isDraft === true,
    headRefName: String(data.headRefName ?? ''),
    baseRefName: String(data.baseRefName ?? ''),
  }
}

export function detailOf(raw: unknown): PullRequestDetail {
  const data = (raw ?? {}) as Record<string, unknown>
  const commits = Array.isArray(data.commits) ? (data.commits as Record<string, unknown>[]) : []
  const comments = Array.isArray(data.comments) ? (data.comments as Record<string, unknown>[]) : []
  const reviews = Array.isArray(data.reviews) ? (data.reviews as Record<string, unknown>[]) : []
  const discussion: PullRequestComment[] = [
    ...comments.map((comment, index) => ({
      id: String(comment.id ?? `comment-${index}`),
      kind: 'comment' as const,
      author: userOf(comment.author),
      body: cleanBody(comment.body),
      createdAt: time(comment.createdAt) ?? 0,
    })),
    // A review with no text and no verdict (a pending one, or the wrapper of inline comments) says nothing here.
    ...reviews
      .map((review, index) => ({
        id: String(review.id ?? `review-${index}`),
        kind: 'review' as const,
        author: userOf(review.author),
        body: cleanBody(review.body),
        createdAt: time(review.submittedAt) ?? 0,
        reviewState: reviewState(review.state),
      }))
      .filter((review) => review.body || (review.reviewState && review.reviewState !== 'commented')),
  ].sort((a, b) => a.createdAt - b.createdAt)

  return {
    ...summaryOf(data),
    body: cleanBody(data.body),
    additions: num(data.additions),
    deletions: num(data.deletions),
    changedFiles: num(data.changedFiles),
    author: userOf(data.author),
    createdAt: time(data.createdAt) ?? 0,
    mergedAt: time(data.mergedAt),
    mergedBy: userOf(data.mergedBy),
    closedAt: time(data.closedAt),
    commits: commits.map((commit) => {
      const authors = Array.isArray(commit.authors) ? commit.authors : []
      return {
        oid: String(commit.oid ?? ''),
        headline: String(commit.messageHeadline ?? ''),
        body: String(commit.messageBody ?? ''),
        authoredAt: time(commit.authoredDate) ?? 0,
        author: userOf(authors[0]),
      }
    }),
    discussion,
  }
}

function reviewState(value: unknown): PullRequestComment['reviewState'] {
  if (value === 'APPROVED') return 'approved'
  if (value === 'CHANGES_REQUESTED') return 'changes_requested'
  if (value === 'DISMISSED') return 'dismissed'
  if (value === 'COMMENTED') return 'commented'
  return undefined
}

function userOf(value: unknown): GitHubUser | null {
  if (!value || typeof value !== 'object') return null
  const user = value as Record<string, unknown>
  const login = typeof user.login === 'string' ? user.login : ''
  const name = typeof user.name === 'string' && user.name ? user.name : null
  if (!login && !name) return null
  return { login, name }
}

/** Markdown as written, without the HTML comments tools leave in pull request bodies. */
function cleanBody(value: unknown) {
  return typeof value === 'string' ? value.replace(/<!--[\s\S]*?-->/g, '').trim() : ''
}

function time(value: unknown): number | null {
  if (typeof value !== 'string' || !value || value.startsWith('0001-')) return null
  const at = Date.parse(value)
  return Number.isNaN(at) ? null : at
}

function num(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    throw new Error('GitHub CLI returned something that is not JSON.')
  }
}

function unavailable(stderr: string) {
  return /gh auth login|not logged in|authentication|GH_TOKEN/i.test(stderr)
}

function ghError(result: GhResult, fallback: string) {
  const message = result.stderr.trim().split('\n')[0] || fallback
  return unavailable(result.stderr) ? new GhUnavailableError(message) : new Error(message)
}
