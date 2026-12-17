import { existsSync } from 'node:fs'
import type { Context } from 'hono'
import { getSession } from '../chat/session-store.ts'
import { readJsonBody as readJson } from '../http/body.ts'
import type { App, AppEnv, Services } from '../http/context.ts'
import { expandHome } from '../projects/folders.ts'
import { gitBranch } from '../projects/git.ts'
import type { SessionDTO } from '../types.ts'
import { listProjects } from '../projects/project-store.ts'
import { accessOf, readInstallations, type Installation } from './installations.ts'
import { GitHubAuthError, GitHubError, createGitHubApi, type GitHubApi, type GitHubFetch } from './github-api.ts'
import {
  PullRequestNotFound,
  findPullRequest,
  readPullRequest,
  readPullRequestFiles,
  readPullRequestSummary,
  userOf,
  type GitHubUser,
  type PullRequestSummary,
} from './pull-requests.ts'
import { readRemotes, type GitHubRepo, type RepoRemotes } from './repo.ts'
import {
  linkPullRequest,
  listSessionLinks,
  parsePullRequestRef,
  recordBranchPullRequest,
  resolvePushedBranch,
  scanSession,
  unlinkPullRequest,
  type LinkSource,
  type SessionLink,
} from './session-links.ts'
import { GITHUB_HEADER, readAccountToken, type GitHubAccounts } from './account.ts'
import { githubToken, removeGitHubToken, saveGitHubToken, type TokenSource } from './token.ts'

/** How long an answer is reused before GitHub is asked again (unless the request says `fresh=1`). */
const SUMMARY_TTL_MS = 60_000
const DETAIL_TTL_MS = 30_000
const FILES_TTL_MS = 5 * 60_000
const REMOTES_TTL_MS = 5 * 60_000
const ACCOUNT_TTL_MS = 5 * 60_000
/** Where the App is installed changes when someone installs it; `fresh=1` asks at once (back from GitHub). */
const INSTALLATIONS_TTL_MS = 5 * 60_000

/** One of this host's projects' GitHub repositories, and whether the account's GitHub App can read it. */
export type HostRepo = {
  repo: string
  /** The projects that push to it. */
  projects: string[]
  installed: boolean
  /** Where to add it: the owner's installation, or the App's install page; null when unknown. */
  installUrl: string | null
}

export type GitHubStatus = {
  connected: boolean
  source: TokenSource | null
  /** The account the token belongs to; null when there is no token or GitHub could not be asked. */
  user: GitHubUser | null
  /** A classic token's scopes (`repo`, …); null for a fine-grained token, which does not list them. */
  scopes: string[] | null
  error?: string
}

/** One pull request of a chat: where it came from, and its summary when GitHub could be asked. */
export type SessionPullRequest = {
  repo: string
  number: number
  url: string
  source: LinkSource
  summary: PullRequestSummary | null
  /**
   * Why there is no summary, when it can be fixed: the GitHub App is not installed on the repository. `installUrl`
   * is where to install it (the owner's installation, or the App's install page); null when unknown.
   */
  blocked?: { reason: 'not-installed'; installUrl: string | null }
}

export type SessionPullRequests = { pullRequests: SessionPullRequest[]; unavailable?: string }

function linkOf(link: SessionLink, number: number) {
  return { repo: link.repo, number, url: `https://github.com/${link.repo}/pull/${number}`, source: link.source }
}

/** Without a token: what the transcript says, a link per numbered pull request. */
function offline(links: SessionLink[]): SessionPullRequest[] {
  return links
    .filter((link) => link.number !== null)
    .map((link) => ({ ...linkOf(link, link.number as number), summary: null }))
}

function parseRepo(value: string): GitHubRepo | null {
  const match = /^([\w.-]+)\/([\w.-]+)$/.exec(value)
  return match ? { owner: match[1], name: match[2] } : null
}

function sameRepo(a: GitHubRepo, b: GitHubRepo) {
  return a.owner.toLowerCase() === b.owner.toLowerCase() && a.name.toLowerCase() === b.name.toLowerCase()
}

function keyOf(repo: string, number: number) {
  return `${repo.toLowerCase()}#${number}`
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
export type GitHubRouteOptions = {
  /** Calls GitHub's API. Tests pass a fake. */
  fetch?: GitHubFetch
  /** Accounts' GitHub links on a standalone desk; null on a host behind a hub (the hub sends the token). */
  accounts?: GitHubAccounts | null
  /** This desk is a hub's host: the hub's `x-agent-desk-github` header carries the account's token. */
  linked?: boolean
}

export function mountGitHubRoutes(app: App, { db, admin }: Services, options: GitHubRouteOptions = {}) {
  const fetcher = options.fetch ?? fetch
  const cached = createCache()
  /** The token answers were cached for; another token (linked, unlinked, replaced) starts afresh. */
  let cachedFor: string | null = null

  /**
   * The token a request reads GitHub with, first found (docs/plan/github.md §4.5): the account's, from the hub's
   * header on a host or from the account's link on a standalone desk; else the token pasted on this host; else
   * `AGENT_DESK_GITHUB_TOKEN`. `account` says it is a GitHub App user token, which reaches a private repository only
   * where the App is installed; `installUrl` is the App's install page, when known.
   */
  async function tokenFor(
    c: Context<AppEnv>,
  ): Promise<{ token: string; account: boolean; installUrl: string | null } | null> {
    if (options.linked) {
      const sent = readAccountToken(c.req.header(GITHUB_HEADER))
      if (sent) return { token: sent.token, account: true, installUrl: sent.installUrl ?? null }
    } else if (options.accounts) {
      const user = c.get('user') as { id: string } | undefined
      const own = user ? await options.accounts.token(user.id) : null
      if (own) return { token: own.token, account: true, installUrl: options.accounts.installUrl() }
    }
    const host = githubToken(db)?.token
    return host ? { token: host, account: false, installUrl: null } : null
  }

  async function api(c: Context<AppEnv>) {
    return (await access(c))?.client ?? null
  }

  /** A client for the request's token, and what kind of token it is. */
  async function access(c: Context<AppEnv>) {
    const found = await tokenFor(c)
    const token = found?.token ?? null
    if (token !== cachedFor) {
      cached.clear()
      cachedFor = token
    }
    return found ? { ...found, client: createGitHubApi(found.token, fetcher) } : null
  }

  /** Where the account's App is installed; null for a token that cannot say (not a GitHub App user token). */
  function installationsOf(found: { account: boolean; client: GitHubApi }, fresh: boolean) {
    if (!found.account) return Promise.resolve(null)
    return cached<Installation[] | null>('installations', INSTALLATIONS_TTL_MS, fresh, () =>
      readInstallations(found.client),
    )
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
    return { session, target: pullRequestTarget(session) }
  }

  function remotesOf(cwd: string) {
    return cached<RepoRemotes | null>(`remotes|${cwd}`, REMOTES_TTL_MS, false, () => readRemotes(cwd))
  }

  /** The folder's remotes for a chat, or null when its folder is gone or has none on GitHub. */
  async function chatRemotes(session: SessionDTO) {
    const own = expandHome(session.workspacePath)
    const cwd = existsSync(own) ? own : expandHome(session.projectPath)
    return existsSync(cwd) ? remotesOf(cwd) : null
  }

  function fail(c: Context<AppEnv>, error: unknown) {
    if (error instanceof GitHubAuthError) return c.json({ error: error.message, unavailable: true }, 503)
    if (error instanceof PullRequestNotFound) return c.json({ error: error.message }, 404)
    return c.json({ error: messageOf(error) }, 502)
  }

  /**
   * Every pull request that belongs to the chat (github/session-links.ts), oldest first: the ones its transcript
   * shows it created, the ones opened from a branch it pushed, the one on its checked-out branch, and any linked by
   * hand. With a token each comes with its summary from GitHub; without one, only what the transcript says
   * (number, repository, link) and `unavailable` says why. GitHub is asked again at most once a minute per chat
   * unless `fresh`.
   */
  async function sessionPullRequests(
    c: Context<AppEnv>,
    session: SessionDTO,
    fresh: boolean,
  ): Promise<SessionPullRequests> {
    scanSession(db, session.id)
    const found = await access(c)
    const client = found?.client ?? null
    if (!found || !client)
      return { pullRequests: offline(listSessionLinks(db, session.id)), unavailable: NOT_CONNECTED }
    try {
      const pullRequests = await cached(`list|${session.id}`, SUMMARY_TTL_MS, fresh, async () => {
        const known = new Map<string, PullRequestSummary>()
        const remotes = await chatRemotes(session)
        const target = pullRequestTarget(session)
        // The checked-out branch's pull request, kept as the chat's once found (unless removed by hand).
        if (target && remotes) {
          const onBranch = await cached<PullRequestSummary | null>(
            `summary|${target.cwd}|${target.branch}`,
            SUMMARY_TTL_MS,
            fresh,
            () => findPullRequest(client, remotes, target.branch),
          )
          if (onBranch) {
            recordBranchPullRequest(db, session.id, onBranch.repo, onBranch.number, target.branch)
            known.set(keyOf(onBranch.repo, onBranch.number), onBranch)
          }
        }
        // Branches the chat pushed: their pull request, if one was opened since.
        for (const link of listSessionLinks(db, session.id)) {
          if (link.number !== null || !link.head) continue
          const pushedTo = parseRepo(link.repo)
          if (!pushedTo) continue
          const upstream = remotes && sameRepo(remotes.origin, pushedTo) ? remotes.upstream : null
          const found = await cached(`head|${link.repo.toLowerCase()}|${link.head}`, SUMMARY_TTL_MS, fresh, () =>
            findPullRequest(client, { origin: pushedTo, upstream }, link.head as string),
          )
          if (found) {
            resolvePushedBranch(db, session.id, link.repo, link.head, found.number)
            known.set(keyOf(found.repo, found.number), found)
          }
        }
        const links = listSessionLinks(db, session.id).filter((link) => link.number !== null)
        const items = await Promise.all(
          links.map(async (link): Promise<SessionPullRequest> => {
            const number = link.number as number
            const repo = parseRepo(link.repo)
            const summary =
              known.get(keyOf(link.repo, number)) ??
              (repo
                ? await cached(`pr|${keyOf(link.repo, number)}`, SUMMARY_TTL_MS, fresh, () =>
                    readPullRequestSummary(client, repo, number),
                  )
                : null)
            return { ...linkOf(link, number), summary }
          }),
        )
        // GitHub would not show some: with the account's token, say when that is because the App is not installed.
        if (items.some((item) => !item.summary)) {
          const installations = await installationsOf(found, fresh)
          if (installations) {
            for (const item of items) {
              const repo = parseRepo(item.repo)
              if (item.summary || !repo) continue
              const where = accessOf(installations, repo)
              if (!where.installed) {
                item.blocked = { reason: 'not-installed', installUrl: where.manageUrl ?? found.installUrl }
              }
            }
          }
        }
        return items
      })
      return { pullRequests }
    } catch (reason) {
      if (reason instanceof GitHubAuthError) {
        return { pullRequests: offline(listSessionLinks(db, session.id)), unavailable: reason.message }
      }
      throw reason
    }
  }

  /**
   * Settings → GitHub → Repositories (docs/plan/github.md §4.6): this host's projects' GitHub repositories, and
   * whether the account's GitHub App is installed on each. `repos` is null without the account's token (a pasted
   * token says nothing about installing).
   */
  app.get('/api/github/repos', async (c) => {
    const found = await access(c)
    if (!found?.account) return c.json({ repos: null })
    try {
      const installations = await installationsOf(found, c.req.query('fresh') === '1')
      if (!installations) return c.json({ repos: null })
      const byRepo = new Map<string, HostRepo>()
      for (const project of listProjects(db)) {
        const folder = expandHome(project.workspacePath)
        if (!existsSync(folder)) continue
        const remotes = await remotesOf(folder)
        for (const repo of [remotes?.upstream ?? null, remotes?.origin ?? null]) {
          if (!repo) continue
          const key = `${repo.owner}/${repo.name}`.toLowerCase()
          const known = byRepo.get(key)
          if (known) {
            if (!known.projects.includes(project.name)) known.projects.push(project.name)
            continue
          }
          const where = accessOf(installations, repo)
          byRepo.set(key, {
            repo: `${repo.owner}/${repo.name}`,
            projects: [project.name],
            installed: where.installed,
            installUrl: where.manageUrl ?? found.installUrl,
          })
        }
      }
      // Not installed first: those are the ones to act on.
      const repos = [...byRepo.values()].sort(
        (a, b) => Number(a.installed) - Number(b.installed) || a.repo.localeCompare(b.repo),
      )
      return c.json({ repos })
    } catch (reason) {
      return fail(c, reason)
    }
  })

  app.get('/api/sessions/:id/pull-requests', async (c) => {
    const { error, session } = located(c)
    if (error) return error
    try {
      return c.json(await sessionPullRequests(c, session, c.req.query('fresh') === '1'))
    } catch (reason) {
      return fail(c, reason)
    }
  })

  /** Links a pull request to the chat by hand: `{ ref }` is a URL, `owner/repo#12`, or a number in the chat's repo. */
  app.post('/api/sessions/:id/pull-requests', async (c) => {
    const { error, session } = located(c)
    if (error) return error
    const body = await readJson(c)
    const remotes = await chatRemotes(session)
    const home = remotes ? (remotes.upstream ?? remotes.origin) : null
    const ref = parsePullRequestRef(
      typeof body?.ref === 'string' ? body.ref : '',
      home ? `${home.owner}/${home.name}` : null,
    )
    if (!ref) return c.json({ error: 'Paste a pull request link, such as https://github.com/owner/repo/pull/12.' }, 400)
    linkPullRequest(db, session.id, ref.repo, ref.number)
    try {
      return c.json(await sessionPullRequests(c, session, true), 201)
    } catch (reason) {
      return fail(c, reason)
    }
  })

  /** Removes a pull request from the chat (`?repo=owner/name`). It stays removed when the transcript is read again. */
  app.delete('/api/sessions/:id/pull-requests/:number', async (c) => {
    const { error, session } = located(c)
    if (error) return error
    const number = Number(c.req.param('number'))
    const repo = c.req.query('repo') ?? ''
    if (!Number.isInteger(number) || number <= 0 || !parseRepo(repo)) {
      return c.json({ error: 'Name the pull request: a number and ?repo=owner/name.' }, 400)
    }
    unlinkPullRequest(db, session.id, repo, number)
    try {
      return c.json(await sessionPullRequests(c, session, true))
    } catch (reason) {
      return fail(c, reason)
    }
  })

  /**
   * The chat's main pull request, or null (none, or no token, which `unavailable` names): an open one wins, then
   * the newest. The list above has every one.
   */
  app.get('/api/sessions/:id/pull-request', async (c) => {
    const { error, session } = located(c)
    if (error) return error
    try {
      const { pullRequests, unavailable } = await sessionPullRequests(c, session, c.req.query('fresh') === '1')
      const shown = pullRequests.filter((item) => item.summary)
      const primary = [...shown].reverse().find((item) => item.summary?.state === 'open') ?? shown.at(-1)
      return c.json({ pullRequest: primary?.summary ?? null, ...(unavailable ? { unavailable } : {}) })
    } catch (reason) {
      return fail(c, reason)
    }
  })

  /** The pull request's repository, the number asked for, and a client, or the response that says why not. */
  async function resolve(c: Context<AppEnv>) {
    const { error, session } = located(c)
    if (error) return { error }
    const number = Number(c.req.param('number'))
    if (!Number.isInteger(number) || number <= 0)
      return { error: c.json({ error: 'Give a pull request number.' }, 400) }
    const client = await api(c)
    if (!client) return { error: c.json({ error: NOT_CONNECTED, unavailable: true }, 503) }
    // A repository the chat's folder uses, or one a pull request linked to the chat is in; never any other.
    const remotes = await chatRemotes(session)
    const candidates = [remotes?.upstream ?? null, remotes?.origin ?? null].filter(
      (repo): repo is GitHubRepo => repo !== null,
    )
    for (const link of listSessionLinks(db, session.id)) {
      const repo = parseRepo(link.repo)
      if (repo && !candidates.some((known) => sameRepo(known, repo))) candidates.push(repo)
    }
    if (candidates.length === 0) return { error: c.json({ error: 'This chat has no GitHub repository.' }, 404) }
    const wanted = parseRepo(c.req.query('repo') ?? '')
    const repo = (wanted && candidates.find((known) => sameRepo(known, wanted))) || candidates[0]
    return { client, number, repo }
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
