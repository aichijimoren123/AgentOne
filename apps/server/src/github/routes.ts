import { existsSync } from 'node:fs'
import type { Context } from 'hono'
import { getSession } from '../chat/session-store.ts'
import { readJsonBody as readJson } from '../http/body.ts'
import type { App, AppEnv, Services } from '../http/context.ts'
import { expandHome } from '../projects/folders.ts'
import { gitBranch } from '../projects/git.ts'
import type { SessionDTO } from '../types.ts'
import { GitHubAuthError, GitHubError, createGitHubApi, type GitHubFetch } from './github-api.ts'
import {
  PullRequestNotFound,
  findPullRequest,
  readPullRequest,
  readPullRequestFiles,
  userOf,
  type GitHubUser,
  type PullRequestSummary,
} from './pull-requests.ts'
import { readRemotes, type GitHubRepo, type RepoRemotes } from './repo.ts'
import { githubToken, removeGitHubToken, saveGitHubToken, type TokenSource } from './token.ts'

/** How long an answer is reused before GitHub is asked again (unless the request says `fresh=1`). */
const SUMMARY_TTL_MS = 60_000
const DETAIL_TTL_MS = 30_000
const FILES_TTL_MS = 5 * 60_000
const REMOTES_TTL_MS = 5 * 60_000
const ACCOUNT_TTL_MS = 5 * 60_000

export type GitHubStatus = {
  connected: boolean
  source: TokenSource | null
  /** The account the token belongs to; null when there is no token or GitHub could not be asked. */
  user: GitHubUser | null
  /** A classic token's scopes (`repo`, …); null for a fine-grained token, which does not list them. */
  scopes: string[] | null
  error?: string
}

type Entry<T> = { at: number; value: Promise<T> }

/** One answer per key, reused for `ttl`; callers asking at once share the request. A failure is not kept. */
function createCache() {
  const entries = new Map<string, Entry<unknown>>()
  function cached<T>(key: string, ttl: number, fresh: boolean, load: () => Promise<T>): Promise<T> {
    const now = Date.now()
    const hit = entries.get(key) as Entry<T> | undefined
    if (hit && !fresh && now - hit.at < ttl) return hit.value
    const value = load()
    entries.set(key, { at: now, value })
    value.catch(() => {
      if (entries.get(key)?.value === value) entries.delete(key)
    })
    return value
  }
  return Object.assign(cached, { clear: () => entries.clear() })
}

/** Where a chat's pull request is looked for: its folder, and the branch checked out there. */
export function pullRequestTarget(session: SessionDTO): { cwd: string; branch: string } | null {
  const own = expandHome(session.workspacePath)
  const cwd = existsSync(own) ? own : expandHome(session.projectPath)
  if (!existsSync(cwd)) return null
  // The branch checked out where the chat works; a removed worktree still names its branch.
  const branch = existsSync(own) ? gitBranch(own) : (session.worktree?.branch ?? null)
  // A detached HEAD reads as a short hash, which no pull request is opened from.
  if (!branch || /^[0-9a-f]{7}$/.test(branch)) return null
  return { cwd, branch }
}

const NOT_CONNECTED = 'Connect GitHub in Settings to see pull requests.'

/**
 * GitHub (docs/plan/desk-gaps.md D18): the token in Settings → GitHub, and a chat's pull request — the one
 * opened from the branch the chat works on, in the repository its `origin` (or `upstream`) remote names.
 * Read-only on GitHub's side.
 */
export function mountGitHubRoutes(app: App, { db, admin }: Services, fetcher: GitHubFetch = fetch) {
  const cached = createCache()

  function api() {
    const found = githubToken(db)
    return found ? createGitHubApi(found.token, fetcher) : null
  }

  async function status(fresh = false): Promise<GitHubStatus> {
    const found = githubToken(db)
    if (!found) return { connected: false, source: null, user: null, scopes: null }
    try {
      const account = await cached(`account|${found.token}`, ACCOUNT_TTL_MS, fresh, async () => {
        const { data, headers } = await createGitHubApi(found.token, fetcher).head('/user')
        const scopes = headers.get('x-oauth-scopes')
        return {
          user: userOf(data),
          scopes:
            scopes === null
              ? null
              : scopes
                  .split(',')
                  .map((scope) => scope.trim())
                  .filter(Boolean),
        }
      })
      return { connected: true, source: found.source, ...account }
    } catch (error) {
      return { connected: true, source: found.source, user: null, scopes: null, error: messageOf(error) }
    }
  }

  app.get('/api/github', async (c) => c.json(await status(c.req.query('fresh') === '1')))

  // The token reads this desk's repositories on GitHub; saving or removing it is an admin action.
  app.put('/api/github/token', admin.require('Save a GitHub token'), async (c) => {
    const body = await readJson(c)
    const token = typeof body?.token === 'string' ? body.token.trim() : ''
    if (!token) return c.json({ error: 'Paste the token first.' }, 400)
    if (token.length > 512 || /\s/.test(token)) return c.json({ error: 'That does not look like a GitHub token.' }, 400)
    try {
      await createGitHubApi(token, fetcher).head('/user')
    } catch (error) {
      if (error instanceof GitHubAuthError) return c.json({ error: 'GitHub refused this token.' }, 400)
      return c.json({ error: messageOf(error) }, 502)
    }
    saveGitHubToken(db, token)
    cached.clear()
    return c.json(await status())
  })

  app.delete('/api/github/token', admin.require('Remove the GitHub token'), async (c) => {
    removeGitHubToken(db)
    cached.clear()
    return c.json(await status())
  })

  function located(c: Context<AppEnv>) {
    const session = getSession(db, c.req.param('id') ?? '')
    if (!session) return { error: c.json({ error: 'Chat not found.' }, 404) }
    return { target: pullRequestTarget(session) }
  }

  function remotesOf(cwd: string) {
    return cached<RepoRemotes | null>(`remotes|${cwd}`, REMOTES_TTL_MS, false, () => readRemotes(cwd))
  }

  /** The repository a pull request number is read from: the one `repo=` names, if it is a remote; else the first. */
  function repoFor(remotes: RepoRemotes, wanted: string | undefined): GitHubRepo {
    const candidates = [remotes.upstream, remotes.origin].filter((repo): repo is GitHubRepo => repo !== null)
    const named = candidates.find((repo) => `${repo.owner}/${repo.name}`.toLowerCase() === wanted?.toLowerCase())
    return named ?? candidates[0]
  }

  function fail(c: Context<AppEnv>, error: unknown) {
    if (error instanceof GitHubAuthError) return c.json({ error: error.message, unavailable: true }, 503)
    if (error instanceof PullRequestNotFound) return c.json({ error: error.message }, 404)
    return c.json({ error: messageOf(error) }, 502)
  }

  /**
   * The chat's pull request, or null: no branch, no GitHub remote, no pull request from the branch, or no token
   * (then `unavailable` says so).
   */
  app.get('/api/sessions/:id/pull-request', async (c) => {
    const { error, target } = located(c)
    if (error) return error
    if (!target) return c.json({ pullRequest: null })
    const client = api()
    if (!client) return c.json({ pullRequest: null, unavailable: NOT_CONNECTED })
    const remotes = await remotesOf(target.cwd)
    if (!remotes) return c.json({ pullRequest: null })
    try {
      const pullRequest = await cached<PullRequestSummary | null>(
        `summary|${target.cwd}|${target.branch}`,
        SUMMARY_TTL_MS,
        c.req.query('fresh') === '1',
        () => findPullRequest(client, remotes, target.branch),
      )
      return c.json({ pullRequest })
    } catch (reason) {
      if (reason instanceof GitHubAuthError) return c.json({ pullRequest: null, unavailable: reason.message })
      return fail(c, reason)
    }
  })

  /** The pull request's repository, the number asked for, and a client, or the response that says why not. */
  async function resolve(c: Context<AppEnv>) {
    const { error, target } = located(c)
    if (error) return { error }
    const number = Number(c.req.param('number'))
    if (!Number.isInteger(number) || number <= 0)
      return { error: c.json({ error: 'Give a pull request number.' }, 400) }
    if (!target) return { error: c.json({ error: 'This chat does not work on a branch.' }, 404) }
    const client = api()
    if (!client) return { error: c.json({ error: NOT_CONNECTED, unavailable: true }, 503) }
    const remotes = await remotesOf(target.cwd)
    if (!remotes) return { error: c.json({ error: 'This folder has no GitHub remote.' }, 404) }
    return { client, number, repo: repoFor(remotes, c.req.query('repo')) }
  }

  app.get('/api/sessions/:id/pull-request/:number', async (c) => {
    const resolved = await resolve(c)
    if (resolved.error) return resolved.error
    const { client, number, repo } = resolved
    try {
      const pullRequest = await cached(
        `detail|${repo.owner}/${repo.name}|${number}`,
        DETAIL_TTL_MS,
        c.req.query('fresh') === '1',
        () => readPullRequest(client, repo, number),
      )
      return c.json({ pullRequest })
    } catch (reason) {
      return fail(c, reason)
    }
  })

  app.get('/api/sessions/:id/pull-request/:number/files', async (c) => {
    const resolved = await resolve(c)
    if (resolved.error) return resolved.error
    const { client, number, repo } = resolved
    try {
      const files = await cached(
        `files|${repo.owner}/${repo.name}|${number}`,
        FILES_TTL_MS,
        c.req.query('fresh') === '1',
        () => readPullRequestFiles(client, repo, number),
      )
      return c.json(files)
    } catch (reason) {
      return fail(c, reason)
    }
  })
}

function messageOf(error: unknown) {
  if (error instanceof GitHubError || error instanceof GitHubAuthError) return error.message
  return error instanceof Error ? error.message : String(error)
}
