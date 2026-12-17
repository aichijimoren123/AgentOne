import { createHash, randomBytes } from 'node:crypto'
import type { Database } from 'bun:sqlite'
import type { Context, Hono } from 'hono'
import { getCookie, setCookie, deleteCookie } from 'hono/cookie'
import { shouldUseSecureCookie, type AuthEnv } from '../auth/account-auth.ts'
import { sha256 } from '../db/ids.ts'
import { readJsonBody } from '../http/body.ts'
import { deskEnv } from '../desk-env.ts'
import { GITHUB_API, type GitHubFetch } from './github-api.ts'
import type { SecretBox } from './secret-box.ts'

/**
 * An Agent Desk account's GitHub account (docs/plan/github.md §4): authorized once through the GitHub App, kept on
 * the server that keeps accounts (a standalone desk, or the hub), and used for every host's chats. This step links
 * with GitHub's device flow; the web redirect, installing the App in the same trip, and signing in with GitHub come
 * later (§4.2, §7).
 */

/** The GitHub App the desk authorizes with. Set by whoever runs the desk until a built-in one ships (§2.2). */
export type GitHubAppConfig = { clientId: string; clientSecret: string | null; slug: string | null }

/** The App this desk uses: `AGENT_DESK_GITHUB_APP_CLIENT_ID` (and `…_CLIENT_SECRET`, `…_SLUG`), or none. */
export function githubAppConfig(env = deskEnv()): GitHubAppConfig | null {
  const clientId = env.AGENT_DESK_GITHUB_APP_CLIENT_ID?.trim()
  if (!clientId) return null
  return {
    clientId,
    clientSecret: env.AGENT_DESK_GITHUB_APP_CLIENT_SECRET?.trim() || null,
    slug: env.AGENT_DESK_GITHUB_APP_SLUG?.trim() || null,
  }
}

export type GitHubAccountStatus = {
  /** Connect sends the browser to GitHub and back (the App's secret is configured); otherwise a code is typed. */
  web: boolean
  /** This server has a GitHub App to link with. */
  available: boolean
  linked: boolean
  login: string | null
  avatarUrl: string | null
  /** The token stopped working (revoked, or expired with no way to renew it): link again. */
  needsReconnect: boolean
  /** Where to install the App on repositories, when its slug is known. */
  installUrl: string | null
  /** How many accounts or organizations the App is installed on that this user can see; null when unknown. */
  installations: number | null
}

export type DeviceStart = { userCode: string; verificationUri: string; expiresAt: number; interval: number }

export type DevicePoll =
  | { status: 'pending' | 'slow_down'; interval: number }
  | { status: 'expired' | 'denied' | 'none' }
  | { status: 'error'; error: string }
  | { status: 'linked'; account: GitHubAccountStatus }

/** The token a host uses for this account, with who it is and where the App is installed from. */
export type AccountToken = { token: string; login: string; installUrl?: string | null }

type LinkRow = {
  user_id: string
  github_id: number
  login: string
  avatar_url: string | null
  client_id: string
  access_token: string
  access_expires_at: number | null
  refresh_token: string | null
  refresh_expires_at: number | null
  needs_reconnect: number
}

type Pending = {
  deviceCode: string
  userCode: string
  verificationUri: string
  expiresAt: number
  interval: number
  lastPollAt: number
}

const DEVICE_CODE_URL = 'https://github.com/login/device/code'
const AUTHORIZE_URL = 'https://github.com/login/oauth/authorize'
/** How long a web sign-in may take, from leaving for GitHub to coming back. */
const STATE_TTL_MS = 10 * 60_000
/** The browser's half of a web sign-in: a cookie only `/auth/github` reads. */
const STATE_COOKIE = 'agent_desk_github_state'
const DEFAULT_RETURN = '#/settings/github'

type StateRow = {
  state: string
  purpose: string
  user_id: string | null
  browser_nonce: string
  code_verifier: string
  redirect_uri: string
  return_to: string
  expires_at: number
}

/** Where to come back to: a hash route of this app, nothing else (no other site, no other path). */
export function safeReturn(value: unknown) {
  return typeof value === 'string' && /^#\/[\w\-/%.]*$/.test(value) && value.length <= 200 ? value : DEFAULT_RETURN
}
const TOKEN_URL = 'https://github.com/login/oauth/access_token'
/** A token this close to expiring is renewed before it is used. */
const RENEW_MARGIN_MS = 5 * 60_000
const INSTALLATIONS_TTL_MS = 5 * 60_000

export type GitHubAccounts = ReturnType<typeof createGitHubAccounts>

export function createGitHubAccounts(options: {
  db: Database
  box: SecretBox
  fetch?: GitHubFetch
  config?: () => GitHubAppConfig | null
  now?: () => number
}) {
  const { db, box } = options
  const fetcher = options.fetch ?? fetch
  const config = options.config ?? (() => githubAppConfig())
  const now = options.now ?? Date.now
  /** One device flow in progress per account; a restart asks for a new code. */
  const pending = new Map<string, Pending>()
  /** The last answer to a poll, per account: a page asking twice within the second is answered the same. */
  const lastAnswer = new Map<string, DevicePoll>()
  /** Renewals in flight, so requests at once share one. */
  const renewing = new Map<string, Promise<AccountToken | null>>()
  const installations = new Map<string, { at: number; count: number | null }>()

  function row(userId: string) {
    return db.query<LinkRow, [string]>('SELECT * FROM github_links WHERE user_id = ?').get(userId)
  }

  async function post(url: string, body: Record<string, string>) {
    const response = await fetcher(url, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': 'application/json', 'user-agent': 'agent-desk' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    })
    return (await response.json().catch(() => ({}))) as Record<string, unknown>
  }

  async function githubUser(token: string) {
    const response = await fetcher(`${GITHUB_API}/user`, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${token}`,
        'x-github-api-version': '2022-11-28',
        'user-agent': 'agent-desk',
      },
      signal: AbortSignal.timeout(20_000),
    })
    if (!response.ok) throw new Error(`GitHub did not say who the token belongs to (${response.status}).`)
    const user = (await response.json()) as { id?: unknown; login?: unknown; avatar_url?: unknown }
    if (typeof user.id !== 'number' || typeof user.login !== 'string') throw new Error('GitHub sent an unknown user.')
    return { id: user.id, login: user.login, avatarUrl: typeof user.avatar_url === 'string' ? user.avatar_url : null }
  }

  /** Keeps a token GitHub just gave, for this account. */
  function save(
    userId: string,
    clientId: string,
    grant: Record<string, unknown>,
    user: { id: number; login: string; avatarUrl: string | null },
  ) {
    const at = now()
    const expiresIn = typeof grant.expires_in === 'number' ? grant.expires_in : null
    const refreshIn = typeof grant.refresh_token_expires_in === 'number' ? grant.refresh_token_expires_in : null
    const refresh = typeof grant.refresh_token === 'string' ? grant.refresh_token : null
    db.query(
      `INSERT INTO github_links (user_id, github_id, login, avatar_url, client_id, access_token, access_expires_at,
         refresh_token, refresh_expires_at, needs_reconnect, linked_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)
       ON CONFLICT(user_id) DO UPDATE SET github_id = excluded.github_id, login = excluded.login,
         avatar_url = excluded.avatar_url, client_id = excluded.client_id, access_token = excluded.access_token,
         access_expires_at = excluded.access_expires_at, refresh_token = excluded.refresh_token,
         refresh_expires_at = excluded.refresh_expires_at, needs_reconnect = 0, updated_at = excluded.updated_at`,
    ).run(
      userId,
      user.id,
      user.login,
      user.avatarUrl,
      clientId,
      box.seal(String(grant.access_token)),
      expiresIn === null ? null : at + expiresIn * 1000,
      refresh ? box.seal(refresh) : null,
      refreshIn === null ? null : at + refreshIn * 1000,
      at,
      at,
    )
    installations.delete(userId)
  }

  async function installationCount(userId: string, token: string) {
    const cached = installations.get(userId)
    if (cached && now() - cached.at < INSTALLATIONS_TTL_MS) return cached.count
    let count: number | null = null
    try {
      const response = await fetcher(`${GITHUB_API}/user/installations?per_page=1`, {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'x-github-api-version': '2022-11-28',
          'user-agent': 'agent-desk',
        },
        signal: AbortSignal.timeout(20_000),
      })
      if (response.ok) {
        const body = (await response.json()) as { total_count?: unknown }
        count = typeof body.total_count === 'number' ? body.total_count : null
      }
    } catch {
      count = null
    }
    installations.set(userId, { at: now(), count })
    return count
  }

  /**
   * The account's token, renewed first when it is about to expire. Null when the account has no GitHub link or
   * the link stopped working (then `needsReconnect` is set and the status says so).
   */
  async function token(userId: string): Promise<AccountToken | null> {
    const link = row(userId)
    if (!link || link.needs_reconnect) return null
    const access = box.open(link.access_token)
    if (!access) return markBroken(userId)
    if (link.access_expires_at === null || link.access_expires_at - now() > RENEW_MARGIN_MS) {
      return { token: access, login: link.login }
    }
    let renewal = renewing.get(userId)
    if (!renewal) {
      renewal = renew(link).finally(() => renewing.delete(userId))
      renewing.set(userId, renewal)
    }
    return renewal
  }

  async function renew(link: LinkRow): Promise<AccountToken | null> {
    const refresh = link.refresh_token ? box.open(link.refresh_token) : null
    if (!refresh || (link.refresh_expires_at !== null && link.refresh_expires_at <= now())) {
      return markBroken(link.user_id)
    }
    const app = config()
    try {
      const grant = await post(TOKEN_URL, {
        client_id: link.client_id,
        // A refresh is accepted only with the App's secret, when the App has one configured here.
        ...(app?.clientSecret && app.clientId === link.client_id ? { client_secret: app.clientSecret } : {}),
        grant_type: 'refresh_token',
        refresh_token: refresh,
      })
      if (typeof grant.access_token !== 'string') return markBroken(link.user_id)
      save(link.user_id, link.client_id, grant, { id: link.github_id, login: link.login, avatarUrl: link.avatar_url })
      return { token: grant.access_token, login: link.login }
    } catch {
      // GitHub could not be reached: try again next time, the link itself is fine.
      return null
    }
  }

  function markBroken(userId: string) {
    db.query('UPDATE github_links SET needs_reconnect = 1, updated_at = ? WHERE user_id = ?').run(now(), userId)
    return null
  }

  /**
   * Keeps a grant GitHub just gave as this account's link. Returns why not when that GitHub account is already
   * another desk account's.
   */
  async function keep(userId: string, clientId: string, grant: Record<string, unknown>): Promise<string | null> {
    const user = await githubUser(String(grant.access_token))
    const taken = db
      .query<{ user_id: string }, [number]>('SELECT user_id FROM github_links WHERE github_id = ?')
      .get(user.id)
    if (taken && taken.user_id !== userId) return `${user.login} is already connected to another Agent Desk account.`
    save(userId, clientId, grant, user)
    return null
  }

  /**
   * Starts the web sign-in (docs/plan/github.md §4.2): a state for this account and this browser, and the GitHub
   * page to send the browser to. `redirectUri` is this desk's `/auth/github/callback`, as registered on the App.
   * Only with the App's secret: GitHub exchanges a web code only for it.
   */
  function startWeb(userId: string, redirectUri: string, returnTo: string) {
    const app = config()
    if (!app?.clientSecret) throw new AccountError('This desk cannot send you to GitHub; use a code instead.', 409)
    const state = randomBytes(32).toString('base64url')
    const nonce = randomBytes(32).toString('base64url')
    const verifier = randomBytes(32).toString('base64url')
    const at = now()
    db.query('DELETE FROM github_oauth_states WHERE expires_at <= ?').run(at)
    db.query(
      `INSERT INTO github_oauth_states (state, purpose, user_id, browser_nonce, code_verifier, redirect_uri, return_to, expires_at)
       VALUES (?, 'link', ?, ?, ?, ?, ?, ?)`,
    ).run(state, userId, sha256(nonce), verifier, redirectUri, safeReturn(returnTo), at + STATE_TTL_MS)
    const url = new URL(AUTHORIZE_URL)
    url.searchParams.set('client_id', app.clientId)
    url.searchParams.set('redirect_uri', redirectUri)
    url.searchParams.set('state', state)
    url.searchParams.set('code_challenge', createHash('sha256').update(verifier).digest('base64url'))
    url.searchParams.set('code_challenge_method', 'S256')
    return { url: url.toString(), nonce }
  }

  /**
   * GitHub sent the browser back. The state must be one this desk issued, unused and unexpired, and the browser must
   * carry the nonce set when it left: a link someone else started cannot be finished in your browser. Answers where
   * to send the browser, and what happened.
   */
  async function finishWeb(input: {
    state: string | undefined
    code: string | undefined
    error: string | undefined
    nonce: string | undefined
  }): Promise<{ returnTo: string; result: 'linked' | 'denied' | 'error'; reason?: string }> {
    const row = input.state
      ? db.query<StateRow, [string]>('SELECT * FROM github_oauth_states WHERE state = ?').get(input.state)
      : null
    if (!row) return { returnTo: DEFAULT_RETURN, result: 'error', reason: 'The sign-in link is not valid. Try again.' }
    // Single use, whatever happens next.
    db.query('DELETE FROM github_oauth_states WHERE state = ?').run(row.state)
    const returnTo = row.return_to
    if (row.expires_at <= now()) return { returnTo, result: 'error', reason: 'The sign-in took too long. Try again.' }
    if (!input.nonce || sha256(input.nonce) !== row.browser_nonce) {
      return { returnTo, result: 'error', reason: 'Finish connecting GitHub in the browser that started it.' }
    }
    if (input.error)
      return { returnTo, result: input.error === 'access_denied' ? 'denied' : 'error', reason: input.error }
    const app = config()
    if (!input.code || !app?.clientSecret || !row.user_id) {
      return { returnTo, result: 'error', reason: 'GitHub did not send a code.' }
    }
    try {
      const grant = await post(TOKEN_URL, {
        client_id: app.clientId,
        client_secret: app.clientSecret,
        code: input.code,
        redirect_uri: row.redirect_uri,
        code_verifier: row.code_verifier,
      })
      if (typeof grant.access_token !== 'string') {
        const reason =
          typeof grant.error_description === 'string' ? grant.error_description : 'GitHub refused the code.'
        return { returnTo, result: 'error', reason }
      }
      const refused = await keep(row.user_id, app.clientId, grant)
      return refused ? { returnTo, result: 'error', reason: refused } : { returnTo, result: 'linked' }
    } catch {
      return { returnTo, result: 'error', reason: 'Could not reach GitHub.' }
    }
  }

  async function status(userId: string): Promise<GitHubAccountStatus> {
    const app = config()
    const link = row(userId)
    const installUrl = app?.slug ? `https://github.com/apps/${encodeURIComponent(app.slug)}/installations/new` : null
    const web = Boolean(app?.clientSecret)
    if (!link) {
      return {
        available: Boolean(app),
        web,
        linked: false,
        login: null,
        avatarUrl: null,
        needsReconnect: false,
        installUrl,
        installations: null,
      }
    }
    const usable = await token(userId)
    return {
      available: Boolean(app),
      web,
      linked: true,
      login: link.login,
      avatarUrl: link.avatar_url,
      needsReconnect: usable === null && Boolean(row(userId)?.needs_reconnect),
      installUrl,
      installations: usable ? await installationCount(userId, usable.token) : null,
    }
  }

  async function startDevice(userId: string): Promise<DeviceStart> {
    const app = config()
    if (!app) throw new AccountError('This desk has no GitHub App to connect with.', 409)
    const body = await post(DEVICE_CODE_URL, { client_id: app.clientId })
    if (typeof body.device_code !== 'string' || typeof body.user_code !== 'string') {
      const reason = typeof body.error_description === 'string' ? body.error_description : body.error
      throw new AccountError(`GitHub did not start the sign-in${reason ? `: ${reason}` : ''}.`, 502)
    }
    const interval = typeof body.interval === 'number' ? body.interval : 5
    const expiresIn = typeof body.expires_in === 'number' ? body.expires_in : 900
    const started: Pending = {
      deviceCode: body.device_code,
      userCode: body.user_code,
      verificationUri:
        typeof body.verification_uri === 'string' ? body.verification_uri : 'https://github.com/login/device',
      expiresAt: now() + expiresIn * 1000,
      interval,
      lastPollAt: 0,
    }
    pending.set(userId, started)
    return {
      userCode: started.userCode,
      verificationUri: started.verificationUri,
      expiresAt: started.expiresAt,
      interval,
    }
  }

  async function pollDevice(userId: string): Promise<DevicePoll> {
    const flow = pending.get(userId)
    const app = config()
    if (!flow || !app) return { status: 'none' }
    const earlier = lastAnswer.get(userId)
    if (earlier && now() - flow.lastPollAt < 1000) return earlier
    const answer = await askDevice(userId, flow, app)
    lastAnswer.set(userId, answer)
    return answer
  }

  async function askDevice(userId: string, flow: Pending, app: GitHubAppConfig): Promise<DevicePoll> {
    if (flow.expiresAt <= now()) {
      pending.delete(userId)
      return { status: 'expired' }
    }
    // Back-to-back asks are answered here; a person coming back to the page is never made to wait.
    if (now() - flow.lastPollAt < 1000) return { status: 'pending', interval: flow.interval }
    flow.lastPollAt = now()
    const grant = await post(TOKEN_URL, {
      client_id: app.clientId,
      device_code: flow.deviceCode,
      grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    })
    if (typeof grant.access_token === 'string') {
      pending.delete(userId)
      const refused = await keep(userId, app.clientId, grant)
      if (refused) return { status: 'error', error: refused }
      return { status: 'linked', account: await status(userId) }
    }
    switch (grant.error) {
      case 'authorization_pending':
        return { status: 'pending', interval: flow.interval }
      case 'slow_down':
        flow.interval = typeof grant.interval === 'number' ? grant.interval : flow.interval + 5
        return { status: 'slow_down', interval: flow.interval }
      case 'expired_token':
        pending.delete(userId)
        return { status: 'expired' }
      case 'access_denied':
        pending.delete(userId)
        return { status: 'denied' }
      default:
        pending.delete(userId)
        return {
          status: 'error',
          error:
            typeof grant.error_description === 'string'
              ? grant.error_description
              : `GitHub did not finish the sign-in${grant.error ? ` (${String(grant.error)})` : ''}.`,
        }
    }
  }

  /** Forgets the link here; with the App's secret, also withdraws the authorization on GitHub. */
  async function unlink(userId: string) {
    const link = row(userId)
    pending.delete(userId)
    installations.delete(userId)
    if (!link) return
    db.query('DELETE FROM github_links WHERE user_id = ?').run(userId)
    const app = config()
    const access = box.open(link.access_token)
    if (app?.clientSecret && app.clientId === link.client_id && access) {
      try {
        await fetcher(`${GITHUB_API}/applications/${encodeURIComponent(app.clientId)}/grant`, {
          method: 'DELETE',
          headers: {
            accept: 'application/vnd.github+json',
            authorization: `Basic ${Buffer.from(`${app.clientId}:${app.clientSecret}`).toString('base64')}`,
            'user-agent': 'agent-desk',
          },
          body: JSON.stringify({ access_token: access }),
          signal: AbortSignal.timeout(20_000),
        })
      } catch {
        // Removed here either way; it can still be withdrawn on GitHub → Settings → Applications.
      }
    }
  }

  /** Where the App is installed from: its page on GitHub, when its slug is configured. */
  function installUrl() {
    const app = config()
    return app?.slug ? `https://github.com/apps/${encodeURIComponent(app.slug)}/installations/new` : null
  }

  return { token, status, startDevice, pollDevice, startWeb, finishWeb, unlink, installUrl }
}

export class AccountError extends Error {
  readonly status: 409 | 502
  constructor(message: string, status: 409 | 502) {
    super(message)
    this.status = status
  }
}

/**
 * `/auth/github`: the signed-in account's GitHub link. Mounted wherever accounts are (a standalone desk, the hub),
 * after `mountAccountAuth`, so every route here needs a session.
 */
export function mountGitHubAccountRoutes<E extends AuthEnv>(
  app: Hono<E>,
  accounts: GitHubAccounts,
  options: { publicUrl?: string } = {},
) {
  const userOf = (c: Context<E>) => c.get('user').id

  /** This desk's callback: its public address when set, else the address the browser used (a dev or LAN desk). */
  function callbackOf(c: Context<E>) {
    if (options.publicUrl) return `${options.publicUrl.replace(/\/+$/, '')}/auth/github/callback`
    const url = new URL(c.req.url)
    const proto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim() || url.protocol.replace(':', '')
    const host = c.req.header('x-forwarded-host')?.split(',')[0]?.trim() || c.req.header('host') || url.host
    return `${proto}://${host}/auth/github/callback`
  }

  app.get('/auth/github', async (c) => c.json(await accounts.status(userOf(c))))

  /**
   * Connect GitHub with one tap (docs/plan/github.md §4.2): the page sends the browser to the URL answered here,
   * in the same window (an iOS home-screen app keeps its cookies that way), and GitHub sends it back to the
   * callback below.
   */
  app.post('/auth/github/authorize', async (c) => {
    const body = await readJsonBody(c)
    try {
      const { url, nonce } = accounts.startWeb(userOf(c), callbackOf(c), safeReturn(body?.returnTo))
      setCookie(c, STATE_COOKIE, nonce, {
        httpOnly: true,
        secure: shouldUseSecureCookie(c, options.publicUrl),
        // Sent on the top-level navigation back from github.com.
        sameSite: 'Lax',
        path: '/auth/github',
        maxAge: STATE_TTL_MS / 1000,
      })
      return c.json({ url })
    } catch (error) {
      if (error instanceof AccountError) return c.json({ error: error.message }, error.status)
      throw error
    }
  })

  /** Where GitHub sends the browser back. Public: the state and the browser's nonce prove who started it. */
  app.get('/auth/github/callback', async (c) => {
    const done = await accounts.finishWeb({
      state: c.req.query('state'),
      code: c.req.query('code'),
      error: c.req.query('error'),
      nonce: getCookie(c, STATE_COOKIE),
    })
    deleteCookie(c, STATE_COOKIE, { path: '/auth/github' })
    const query = new URLSearchParams({ github: done.result })
    if (done.reason && done.result === 'error') query.set('reason', done.reason)
    return c.redirect(`/?${query}${done.returnTo}`, 302)
  })

  app.post('/auth/github/device', async (c) => {
    try {
      return c.json(await accounts.startDevice(userOf(c)))
    } catch (error) {
      if (error instanceof AccountError) return c.json({ error: error.message }, error.status)
      return c.json({ error: 'Could not reach GitHub.' }, 502)
    }
  })

  app.post('/auth/github/device/poll', async (c) => {
    try {
      return c.json(await accounts.pollDevice(userOf(c)))
    } catch {
      return c.json({ status: 'error', error: 'Could not reach GitHub.' } satisfies DevicePoll)
    }
  })

  app.delete('/auth/github', async (c) => {
    await accounts.unlink(userOf(c))
    return c.json(await accounts.status(userOf(c)))
  })
}

/**
 * What the hub tells a host about the signed-in account's GitHub, on requests that read GitHub (§4.4): the
 * token, for this request only. Base64url JSON, like the device header.
 */
export const GITHUB_HEADER = 'x-agent-desk-github'

export function encodeAccountToken(token: AccountToken) {
  return Buffer.from(JSON.stringify(token)).toString('base64url')
}

export function readAccountToken(header: string | undefined): AccountToken | null {
  if (!header) return null
  try {
    const value = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as Partial<AccountToken>
    return typeof value.token === 'string' && value.token && typeof value.login === 'string'
      ? {
          token: value.token,
          login: value.login,
          // Only a page on github.com: it becomes a link in the page.
          ...(typeof value.installUrl === 'string' && value.installUrl.startsWith('https://github.com/')
            ? { installUrl: value.installUrl }
            : {}),
        }
      : null
  } catch {
    return null
  }
}

/** Host paths (after `/api`) that read GitHub, so the hub adds the account's token to them and to nothing else. */
export function readsGitHub(path: string) {
  return (
    /^\/api\/sessions\/[^/]+\/pull-requests?(?:\/|\?|$)/.test(path) || /^\/api\/github(?:\/repos)?(?:\?|$)/.test(path)
  )
}
