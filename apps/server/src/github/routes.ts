import { existsSync } from 'node:fs'
import type { Context } from 'hono'
import { getSession } from '../chat/session-store.ts'
import type { App, AppEnv, Services } from '../http/context.ts'
import { expandHome } from '../projects/folders.ts'
import { gitBranch } from '../projects/git.ts'
import type { SessionDTO } from '../types.ts'
import {
  GhUnavailableError,
  findPullRequest,
  readPullRequest,
  readPullRequestFiles,
  runGh,
  type GhRunner,
  type PullRequestSummary,
} from './pull-requests.ts'

/** How long an answer is reused before `gh` is asked again (unless the request says `fresh=1`). */
const SUMMARY_TTL_MS = 60_000
const DETAIL_TTL_MS = 30_000
const FILES_TTL_MS = 5 * 60_000

type Entry<T> = { at: number; value: Promise<T> }

/** One answer per key, reused for `ttl`; callers asking at once share the request. A failure is not kept. */
function createCache() {
  const entries = new Map<string, Entry<unknown>>()
  return function cached<T>(key: string, ttl: number, fresh: boolean, load: () => Promise<T>): Promise<T> {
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
}

/** Where `gh` runs for a chat, and the branch whose pull request is the chat's. */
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

/**
 * A chat's pull request (docs/plan/desk-gaps.md D18), read with `gh`: the one opened from the branch the
 * chat works on. Read-only.
 */
export function mountPullRequestRoutes(app: App, { db }: Services, run: GhRunner = runGh) {
  const cached = createCache()

  function located(c: Context<AppEnv>) {
    const session = getSession(db, c.req.param('id') ?? '')
    if (!session) return { error: c.json({ error: 'Chat not found.' }, 404) }
    return { session, target: pullRequestTarget(session) }
  }

  function fail(c: Context<AppEnv>, error: unknown) {
    if (error instanceof GhUnavailableError) return c.json({ error: error.message, unavailable: true }, 503)
    return c.json({ error: error instanceof Error ? error.message : String(error) }, 502)
  }

  /** The chat's pull request, or null (no branch, no pull request, or no signed-in `gh`). */
  app.get('/api/sessions/:id/pull-request', async (c) => {
    const { error, target } = located(c)
    if (error) return error
    if (!target) return c.json({ pullRequest: null })
    const fresh = c.req.query('fresh') === '1'
    try {
      const pullRequest = await cached<PullRequestSummary | null>(
        `summary|${target.cwd}|${target.branch}`,
        SUMMARY_TTL_MS,
        fresh,
        () => findPullRequest(run, target.cwd, target.branch),
      )
      return c.json({ pullRequest })
    } catch (reason) {
      if (reason instanceof GhUnavailableError) return c.json({ pullRequest: null, unavailable: reason.message })
      return fail(c, reason)
    }
  })

  function numberOf(c: Context<AppEnv>) {
    const value = Number(c.req.param('number'))
    return Number.isInteger(value) && value > 0 ? value : null
  }

  app.get('/api/sessions/:id/pull-request/:number', async (c) => {
    const { error, target } = located(c)
    if (error) return error
    const number = numberOf(c)
    if (!number) return c.json({ error: 'Give a pull request number.' }, 400)
    if (!target) return c.json({ error: 'This chat does not work on a branch.' }, 404)
    try {
      const pullRequest = await cached(
        `detail|${target.cwd}|${number}`,
        DETAIL_TTL_MS,
        c.req.query('fresh') === '1',
        () => readPullRequest(run, target.cwd, number),
      )
      return c.json({ pullRequest })
    } catch (reason) {
      return fail(c, reason)
    }
  })

  app.get('/api/sessions/:id/pull-request/:number/files', async (c) => {
    const { error, target } = located(c)
    if (error) return error
    const number = numberOf(c)
    if (!number) return c.json({ error: 'Give a pull request number.' }, 400)
    if (!target) return c.json({ error: 'This chat does not work on a branch.' }, 404)
    try {
      const files = await cached(`files|${target.cwd}|${number}`, FILES_TTL_MS, c.req.query('fresh') === '1', () =>
        readPullRequestFiles(run, target.cwd, number),
      )
      return c.json(files)
    } catch (reason) {
      return fail(c, reason)
    }
  })
}
