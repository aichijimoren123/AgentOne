import type { ChangeStatus } from '../changes/git-changes.ts'
import type { GitHubApi } from './github-api.ts'
import type { GitHubRepo, RepoRemotes } from './repo.ts'

/**
 * A chat's pull request on GitHub, read through the REST API (docs/plan/desk-gaps.md D18). Read-only: the desk
 * never creates, comments on, or merges a pull request here.
 */

export type PullRequestState = 'open' | 'closed' | 'merged'

export type GitHubUser = { login: string; avatarUrl: string | null }

/** Enough to show the chat's View PR button and the page's header before the rest loads. */
export type PullRequestSummary = {
  number: number
  title: string
  url: string
  state: PullRequestState
  draft: boolean
  headRefName: string
  baseRefName: string
  /** `owner/name` of the repository the pull request is in, which the detail and files are read from. */
  repo: string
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

/** Past this much patch text the rest of the files come without their diffs. */
const MAX_PATCH_BYTES = 6 * 1024 * 1024
/** GitHub lists at most 3,000 files of a pull request, 100 a page. */
const FILE_PAGES = 30
/** Commits, comments and reviews: the first 300 of each. */
const THREAD_PAGES = 3

type Raw = Record<string, unknown>

/**
 * The pull request opened from `branch`: in `upstream` when the folder is a fork, else in `origin`, with the head
 * on `origin`'s owner. An open one wins over closed ones; otherwise the newest. Null when there is none.
 */
export async function findPullRequest(
  api: GitHubApi,
  remotes: RepoRemotes,
  branch: string,
): Promise<PullRequestSummary | null> {
  const head = `${remotes.origin.owner}:${branch}`
  for (const repo of [remotes.upstream, remotes.origin]) {
    if (!repo) continue
    const pulls = await api.get<Raw[]>(`${repoPath(repo)}/pulls?state=all&per_page=20&head=${encodeURIComponent(head)}`)
    if (!pulls || pulls.length === 0) continue
    const chosen = pulls.find((pull) => pull.state === 'open') ?? pulls[0]
    return summaryOf(chosen, repo)
  }
  return null
}

/** One pull request's summary, by number; null when the repository has no such pull request (or cannot be seen). */
export async function readPullRequestSummary(
  api: GitHubApi,
  repo: GitHubRepo,
  number: number,
): Promise<PullRequestSummary | null> {
  const pull = await api.get<Raw>(`${repoPath(repo)}/pulls/${number}`)
  return pull ? summaryOf(pull, repo) : null
}

export async function readPullRequest(api: GitHubApi, repo: GitHubRepo, number: number): Promise<PullRequestDetail> {
  const base = `${repoPath(repo)}`
  const [pull, commits, comments, reviews] = await Promise.all([
    api.get<Raw>(`${base}/pulls/${number}`),
    api.list<Raw>(`${base}/pulls/${number}/commits?per_page=100`, THREAD_PAGES),
    api.list<Raw>(`${base}/issues/${number}/comments?per_page=100`, THREAD_PAGES),
    api.list<Raw>(`${base}/pulls/${number}/reviews?per_page=100`, THREAD_PAGES),
  ])
  if (!pull) throw new PullRequestNotFound(`Pull request #${number} is not in ${repo.owner}/${repo.name}.`)
  return detailOf(pull, repo, commits.items, comments.items, reviews.items)
}

/** Every file of the pull request with its diff (up to GitHub's 3,000), the pages read in parallel. */
export async function readPullRequestFiles(
  api: GitHubApi,
  repo: GitHubRepo,
  number: number,
): Promise<PullRequestFiles> {
  const { items, complete } = await api.list<Raw>(`${repoPath(repo)}/pulls/${number}/files?per_page=100`, FILE_PAGES)
  const files = filesOf(items)
  return { files: files.files, truncated: files.truncated || !complete }
}

export class PullRequestNotFound extends Error {}

export function filesOf(raw: Raw[]): PullRequestFiles {
  const files: PullRequestFile[] = []
  let bytes = 0
  let truncated = false
  for (const item of raw) {
    let patch = typeof item.patch === 'string' ? item.patch : null
    if (patch) {
      bytes += patch.length
      if (bytes > MAX_PATCH_BYTES) {
        patch = null
        truncated = true
      }
    }
    const oldPath = typeof item.previous_filename === 'string' ? item.previous_filename : undefined
    files.push({
      path: String(item.filename ?? ''),
      ...(oldPath ? { oldPath } : {}),
      status: fileStatus(item.status),
      additions: num(item.additions),
      deletions: num(item.deletions),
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

export function summaryOf(raw: Raw, repo: GitHubRepo): PullRequestSummary {
  const head = (raw.head ?? {}) as Raw
  const base = (raw.base ?? {}) as Raw
  return {
    number: num(raw.number),
    title: String(raw.title ?? ''),
    url: String(raw.html_url ?? ''),
    state: raw.merged_at ? 'merged' : raw.state === 'closed' ? 'closed' : 'open',
    draft: raw.draft === true,
    headRefName: String(head.ref ?? ''),
    baseRefName: String(base.ref ?? ''),
    repo: `${repo.owner}/${repo.name}`,
  }
}

export function detailOf(
  pull: Raw,
  repo: GitHubRepo,
  commits: Raw[],
  comments: Raw[],
  reviews: Raw[],
): PullRequestDetail {
  const discussion: PullRequestComment[] = [
    ...comments.map((comment, index) => ({
      id: `comment-${comment.id ?? index}`,
      kind: 'comment' as const,
      author: userOf(comment.user),
      body: cleanBody(comment.body),
      createdAt: time(comment.created_at) ?? 0,
    })),
    // A review with no text that only "commented" is the wrapper of line comments: nothing to show here.
    ...reviews
      .map((review, index) => ({
        id: `review-${review.id ?? index}`,
        kind: 'review' as const,
        author: userOf(review.user),
        body: cleanBody(review.body),
        createdAt: time(review.submitted_at) ?? 0,
        reviewState: reviewState(review.state),
      }))
      .filter((review) => review.reviewState && (review.body || review.reviewState !== 'commented')),
  ].sort((a, b) => a.createdAt - b.createdAt)

  return {
    ...summaryOf(pull, repo),
    body: cleanBody(pull.body),
    additions: num(pull.additions),
    deletions: num(pull.deletions),
    changedFiles: num(pull.changed_files),
    author: userOf(pull.user),
    createdAt: time(pull.created_at) ?? 0,
    mergedAt: time(pull.merged_at),
    mergedBy: userOf(pull.merged_by),
    closedAt: time(pull.closed_at),
    commits: commits.map((item) => {
      const commit = (item.commit ?? {}) as Raw
      const gitAuthor = (commit.author ?? {}) as Raw
      const message = String(commit.message ?? '')
      const [headline, ...rest] = message.split('\n')
      return {
        oid: String(item.sha ?? ''),
        headline,
        body: rest.join('\n').trim(),
        authoredAt: time(gitAuthor.date) ?? 0,
        // The GitHub account when the email is linked to one; else the name git recorded.
        author: userOf(item.author) ?? (gitAuthor.name ? { login: String(gitAuthor.name), avatarUrl: null } : null),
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
  // PENDING: a review not submitted yet, which only its author sees.
  return undefined
}

export function userOf(value: unknown): GitHubUser | null {
  if (!value || typeof value !== 'object') return null
  const user = value as Raw
  const login = typeof user.login === 'string' ? user.login : ''
  if (!login) return null
  return { login, avatarUrl: typeof user.avatar_url === 'string' ? user.avatar_url : null }
}

export function repoPath(repo: GitHubRepo) {
  return `/repos/${encodeURIComponent(repo.owner)}/${encodeURIComponent(repo.name)}`
}

/** Markdown as written, without the HTML comments tools leave in pull request bodies. */
function cleanBody(value: unknown) {
  return typeof value === 'string' ? value.replace(/<!--[\s\S]*?-->/g, '').trim() : ''
}

function time(value: unknown): number | null {
  if (typeof value !== 'string' || !value) return null
  const at = Date.parse(value)
  return Number.isNaN(at) ? null : at
}

function num(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}
