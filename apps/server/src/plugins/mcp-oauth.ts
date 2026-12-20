import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import {
  completeMcpSignIn,
  listenForLoopbackSignIn,
  McpSignInCancelledError,
  parseWwwAuthenticate,
  responseFromRedirectUrl,
  startMcpSignIn,
  waitForLoopbackSignIn,
  type McpClientMetadataDocuments,
  type McpLoopbackCallback,
  type McpOAuthServerStore,
  type McpAuthorizationResponse,
  type McpOAuthSettings,
  type McpSignInRedirect,
  type OAuthChallenge,
} from '@earendil-works/pi-mcp/oauth'
import { readJsonObject } from './json-file.ts'

/**
 * Signing in to an OAuth-protected MCP server from the browser (docs/plan/plugins-and-models.md, D6).
 *
 * `pi`'s sign-in (`signInMcpServer`) is not exported, but the steps it is built from are, so this does
 * the same with the same identity and the same credentials file:
 *
 * 1. listen on this machine's loopback, exactly as `pi mcp login` does, so a browser that happens to
 *    run here finishes without pasting anything;
 * 2. `startMcpSignIn` refreshes stored tokens when it can, else returns the authorization URL;
 * 3. the URL goes to the browser that asked; the user approves, then pastes the address bar back
 *    (`responseFromRedirectUrl`), or the loopback callback wins — whichever comes first;
 * 4. `completeMcpSignIn` exchanges the code and saves the tokens.
 *
 * Each step is a plain function, so a sign-in spans several requests: the state waits here, keyed by
 * an id the browser holds, for up to five minutes.
 *
 * Behind a hub (docs/plan/mcp-oauth-hub-callback.md) the redirect URI is a public address on the hub
 * instead of loopback: the provider sends the browser there, the hub forwards it to this machine
 * (`receive`), and nothing is pasted. That mode registers its own client, named Agent Desk, by dynamic
 * client registration, because pi refreshes tokens with the stored client and would refresh a Client ID
 * Metadata Document sign-in with pi.dev's document instead.
 */

/**
 * pi's Client ID Metadata Documents on pi.dev. Identical to pi's own, so a server that saw a `pi`
 * sign-in half-finished picks up here.
 */
const PI_CLIENT_METADATA_DOCUMENTS: McpClientMetadataDocuments = {
  baseUrl: 'https://pi.dev/oauth',
  // Every loopback redirect whose path is `/callback` is in the document, on any port (RFC 8252).
  listsRedirectUrl: (callbackUrl) => {
    const url = new URL(callbackUrl)
    return url.hostname !== '[::1]' && url.pathname === '/callback'
  },
}

/** The name sent with a dynamic client registration; pi sends this too. */
const CLIENT_NAME = 'pi'
/** The route that takes the provider's redirect on this machine; the hub forwards `/api/terminals/<id>/…` to it. */
export const MCP_OAUTH_CALLBACK_PATH = '/api/plugins/mcp/oauth/callback'

/** The name a sign-in through the hub registers, shown on the provider's authorization page. */
const CALLBACK_CLIENT_NAME = 'Agent Desk'
const SIGN_IN_TTL_MS = 5 * 60_000
/** How long a finished sign-in keeps answering, so a page that asks just after `done` still sees it. */
const KEEP_ANSWER_MS = 60_000
/** A refresh lock its holder stopped renewing (the process died) is taken over after this. */
const LOCK_STALE_MS = 20_000
const LOCK_WAIT_MS = 25_000
const LOCK_RETRY_MS = 100

/**
 * How the authorization response comes back. `callback`: the provider redirects to the hub, which hands it
 * to this machine, so the browser does nothing more. `paste`: the loopback redirect, which only a browser on
 * this machine reaches by itself; any other pastes the address bar back.
 */
export type SignInMode = 'callback' | 'paste'

export type SignInStatus =
  | { state: 'pending'; authorizationUrl: string; redirectUrl: string; mode: SignInMode }
  | { state: 'done' }
  | { state: 'failed'; error: string }

export type SignInStarted = { id: string; authorizationUrl: string; redirectUrl: string; mode: SignInMode }

/** What the provider put on the redirect URI: an authorization code, or an error. */
export type CallbackParams = {
  code?: string | null
  state?: string | null
  iss?: string | null
  error?: string | null
  errorDescription?: string | null
}

type Pending = {
  name: string
  serverUrl: string
  authorization: McpSignInRedirect
  mode: SignInMode
  /** The loopback callback server; null when the redirect goes to the hub. */
  callback: McpLoopbackCallback | null
  /** Hands over a response that arrived through the hub's callback (`receive`). */
  arrive: (response: McpAuthorizationResponse | Error) => void
  paste: (url: string | undefined) => void
  abort: () => void
  done: Promise<void>
  status: 'pending' | 'done' | 'failed'
  error: string | null
  timer: ReturnType<typeof setTimeout>
}

export type McpOAuthService = ReturnType<typeof createMcpOAuthService>

/** `mcp-auth.json`, the file `pi mcp login` writes: one entry per server name and URL. */
function createCredentialStore(file: string) {
  const key = (name: string, serverUrl: string) => `mcp__${name.replace(/-/g, '_')}|${String(new URL(serverUrl))}`

  function read(): Record<string, unknown> {
    if (!existsSync(file)) return {}
    const text = readFileSync(file, 'utf8').trim()
    if (!text) return {}
    try {
      const parsed = JSON.parse(text) as unknown
      return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {}
    } catch {
      return {}
    }
  }

  /** Writes through a temporary file, so a crash cannot leave half a `mcp-auth.json`. */
  function write(data: Record<string, unknown>) {
    mkdirSync(join(file, '..'), { recursive: true, mode: 0o700 })
    const temporary = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    writeFileSync(temporary, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 })
    renameSync(temporary, file)
  }

  /** pi keeps refreshes apart with a lock file per server; this does the same with a directory. */
  async function withRefreshLock<T>(name: string, serverUrl: string, fn: () => Promise<T>): Promise<T> {
    const lock = join(
      join(file, '..'),
      `mcp-auth-refresh-${key(name, serverUrl)
        .replace(/[^A-Za-z0-9_-]/g, '_')
        .slice(0, 60)}.lock`,
    )
    const deadline = Date.now() + LOCK_WAIT_MS
    for (;;) {
      try {
        mkdirSync(lock, { recursive: false })
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        try {
          if (Date.now() - statSync(lock).mtimeMs > LOCK_STALE_MS) {
            rmSync(lock, { recursive: true, force: true })
            continue
          }
        } catch {
          continue
        }
        if (Date.now() > deadline) break // Someone else is refreshing; sign in instead of waiting forever.
        await sleep(LOCK_RETRY_MS)
      }
    }
    try {
      return await fn()
    } finally {
      rmSync(lock, { recursive: true, force: true })
    }
  }

  function forServer(name: string, serverUrl: string): McpOAuthServerStore {
    const entry = key(name, serverUrl)
    return {
      load: () => read()[entry] as never,
      save: (state) => {
        const data = read()
        data[entry] = state
        write(data)
      },
      withRefreshLock: (fn) => withRefreshLock(name, serverUrl, fn),
    }
  }

  function tokens(name: string, serverUrl: string) {
    const value = read()[key(name, serverUrl)] as { tokens?: { access_token?: string } } | undefined
    return value?.tokens
  }

  function remove(name: string, serverUrl: string) {
    const entry = key(name, serverUrl)
    const data = read()
    if (!(entry in data)) return false
    delete data[entry]
    write(data)
    return true
  }

  return { forServer, tokens, remove }
}

export function createMcpOAuthService({
  agentDir,
  onChange = () => {},
  callbackUrl = () => null,
}: {
  agentDir: string
  /** Called when a sign-in starts, finishes or fails, so every browser can re-read it. */
  onChange?: () => void
  /**
   * The public redirect URI on the hub that reaches this machine (`link/terminal-link.ts`), or null for the
   * loopback redirect. Asked at each sign-in: a terminal learns its hub address only once it has joined.
   */
  callbackUrl?: () => string | null
}) {
  // The file pi reads and writes, so a sign-in here is a sign-in for the `pi` command line too.
  const credentials = createCredentialStore(join(agentDir, 'mcp-auth.json'))
  const pending = new Map<string, Pending>()
  const byServer = new Map<string, string>()
  let counter = 0

  const serverKey = (name: string, url: string) => `${name}|${url}`

  /** Drops a sign-in for good: its callback port closes and no answer refers to it any more. */
  function forget(id: string) {
    const item = pending.get(id)
    if (!item) return
    pending.delete(id)
    if (byServer.get(serverKey(item.name, item.serverUrl)) === id) byServer.delete(serverKey(item.name, item.serverUrl))
    clearTimeout(item.timer)
    void item.callback?.callback.close().catch(() => undefined)
  }

  /**
   * The sign-in is over: free the port and let a new one start, but keep the answer readable for a
   * moment, so a page that asks a second later still sees `done` (or why it failed).
   */
  function settle(item: Pending) {
    clearTimeout(item.timer)
    const key = serverKey(item.name, item.serverUrl)
    for (const [id, waiting] of pending) if (waiting === item && byServer.get(key) === id) byServer.delete(key)
    void item.callback?.callback.close().catch(() => undefined)
    const id = [...pending].find(([, waiting]) => waiting === item)?.[0]
    if (!id) return
    item.timer = setTimeout(() => forget(id), KEEP_ANSWER_MS)
    item.timer.unref?.()
  }

  function configOf(cwd: string, name: string): Record<string, unknown> | null {
    const project = readJsonObject(join(cwd, '.pi', 'mcp.json')).mcpServers as Record<string, unknown> | undefined
    const user = readJsonObject(join(agentDir, 'mcp.json')).mcpServers as Record<string, unknown> | undefined
    const fromProject = project?.[name]
    if (fromProject && typeof fromProject === 'object' && !Array.isArray(fromProject))
      return fromProject as Record<string, unknown>
    const fromUser = user?.[name]
    if (fromUser && typeof fromUser === 'object' && !Array.isArray(fromUser)) return fromUser as Record<string, unknown>
    return null
  }

  /** pi's own rule: HTTP, no fixed `Authorization` header, and no other provider's token. */
  function oauthUrlOf(config: Record<string, unknown> | null): { url: string } | { error: string } {
    if (!config) return { error: 'That server is not configured on this machine.' }
    if (typeof config.url !== 'string' || !config.url.trim()) {
      return { error: 'That is a local (stdio) server; only HTTP servers sign in.' }
    }
    const auth = config.auth as Record<string, unknown> | undefined
    if (auth && typeof auth.provider === 'string') {
      return { error: "That server uses another provider's credentials; sign in to that provider instead." }
    }
    const headers = (config.headers ?? {}) as Record<string, unknown>
    if (Object.keys(headers).some((header) => header.toLowerCase() === 'authorization')) {
      return { error: 'That server sends a fixed Authorization header, so it does not use OAuth.' }
    }
    return { url: config.url }
  }

  /** The entry's `oauth` block, in the shape pi-mcp's sign-in takes it. */
  function settingsOf(config: Record<string, unknown>): McpOAuthSettings {
    const oauth = (config.oauth ?? {}) as Record<string, unknown>
    const text = (field: string) =>
      typeof oauth[field] === 'string' && oauth[field] ? (oauth[field] as string) : undefined
    const port = typeof oauth.callbackPort === 'number' ? oauth.callbackPort : undefined
    const registration = text('clientRegistration')
    const metadata = text('authServerMetadataUrl')
    return {
      clientId: text('clientId'),
      clientSecret: text('clientSecret'),
      callbackPort: port,
      callbackUrl: text('callbackUrl'),
      scope: text('scope'),
      clientName: text('clientName'),
      clientRegistration:
        registration === 'dcr' || registration === 'cimd' || registration === 'auto' ? registration : undefined,
      authServerMetadataUrl: metadata ? new URL(metadata) : undefined,
    }
  }

  /**
   * What the server asks for: a 401 carries the resource metadata URL and scope to sign in with, and
   * proves the server wants OAuth at all.
   */
  async function challengeOf(url: string): Promise<OAuthChallenge | null | string> {
    try {
      const response = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 1,
          method: 'initialize',
          params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'agent-desk', version: '1' } },
        }),
        signal: AbortSignal.timeout(15_000),
      })
      if (response.status !== 401 && response.status !== 403) return null
      return parseWwwAuthenticate(response.headers.get('www-authenticate'))
    } catch (error) {
      return error instanceof Error ? error.message : String(error)
    }
  }

  /**
   * The hub's redirect URI, when this sign-in can use it: a client registered in advance (`clientId`), a
   * loopback redirect of its own (`callbackUrl`, `callbackPort`) or a Client ID Metadata Document
   * (`cimd`) keeps the loopback redirect it was set up for.
   */
  function hubRedirect(settings: McpOAuthSettings) {
    if (settings.clientId || settings.callbackUrl || settings.callbackPort !== undefined) return null
    if (settings.clientRegistration === 'cimd') return null
    return callbackUrl()
  }

  /**
   * Starts a sign-in and returns its id, the URL to open, the redirect URI, and whether the browser has to
   * paste the redirect back. A second sign-in to the same server replaces the first.
   */
  async function start(cwd: string, name: string, onDone?: () => void): Promise<SignInStarted | { error: string }> {
    const config = configOf(cwd, name)
    const target = oauthUrlOf(config)
    if ('error' in target) return { error: target.error }
    const { url } = target

    // A sign-in that is still waiting is the one to finish: a page that reloaded, or a second click,
    // gets the same authorization URL and the same loopback port instead of orphaning the first.
    const previous = byServer.get(serverKey(name, url))
    if (previous) {
      const item = pending.get(previous)
      if (item?.status === 'pending') {
        return {
          id: previous,
          authorizationUrl: item.authorization.authorizationUrl,
          redirectUrl: item.authorization.redirectUrl,
          mode: item.mode,
        }
      }
      forget(previous)
    }

    const configured = settingsOf(config!)
    const hub = hubRedirect(configured)
    const mode: SignInMode = hub ? 'callback' : 'paste'
    // Through the hub: a client of our own, registered for the hub's redirect URI and kept in mcp-auth.json,
    // which is the one pi refreshes with.
    const settings: McpOAuthSettings = hub
      ? { ...configured, clientRegistration: 'dcr', clientName: configured.clientName ?? CALLBACK_CLIENT_NAME }
      : configured
    const documents = hub ? undefined : PI_CLIENT_METADATA_DOCUMENTS
    const challenge = await challengeOf(url)
    if (challenge === null) {
      return { error: `"${name}" answered without asking for a sign-in, so it does not use OAuth.` }
    }
    if (typeof challenge === 'string') return { error: `Could not reach "${name}": ${challenge}` }

    const store = credentials.forServer(name, url)
    const controller = new AbortController()
    let callback: McpLoopbackCallback | null = null
    if (!hub) {
      try {
        callback = await listenForLoopbackSignIn({
          serverUrl: url,
          store,
          settings,
          clientMetadataDocuments: documents,
        })
      } catch (error) {
        return { error: `Could not open the sign-in callback on this machine: ${describe(error)}` }
      }
    }
    const redirectUrl = hub ?? callback!.redirectUrl

    const signIn = {
      serverUrl: url,
      store,
      settings,
      redirectUrl,
      challenge,
      clientName: settings.clientName ?? CLIENT_NAME,
      clientMetadataDocuments: documents,
      signal: controller.signal,
    }

    let authorization: McpSignInRedirect
    try {
      const step = await startMcpSignIn(signIn)
      if (step.kind === 'authorized') {
        await callback?.callback.close().catch(() => undefined)
        onDone?.()
        return { id: 'authorized', authorizationUrl: '', redirectUrl, mode }
      }
      authorization = step
    } catch (error) {
      await callback?.callback.close().catch(() => undefined)
      return { error: `Could not start the sign-in: ${describe(error)}` }
    }

    let answer: (url: string | undefined) => void = () => undefined
    const pasted = new Promise<string | undefined>((resolve) => {
      answer = resolve
    })
    let arrive: (response: McpAuthorizationResponse | Error) => void = () => undefined
    const arrived = new Promise<McpAuthorizationResponse | Error>((resolve) => {
      arrive = resolve
    })
    const id = `signin_${++counter}_${randomBytes(4).toString('hex')}`

    const item: Pending = {
      name,
      serverUrl: url,
      authorization,
      mode,
      callback,
      arrive: (response) => arrive(response),
      paste: (value) => answer(value ?? undefined),
      abort: () => {
        controller.abort()
        answer(undefined)
      },
      done: Promise.resolve(),
      status: 'pending',
      error: null,
      timer: setTimeout(() => {
        item.error = 'The sign-in timed out. Start it again.'
        item.status = 'failed'
        item.abort()
      }, SIGN_IN_TTL_MS),
    }
    item.timer.unref?.()
    pending.set(id, item)
    byServer.set(serverKey(name, url), id)
    onChange()

    item.done = (async () => {
      try {
        const response = callback
          ? await waitForLoopbackSignIn({
              callback: callback.callback,
              authorization,
              // The user finishes by pasting the address bar back; cancelling the prompt cancels the sign-in.
              promptForRedirectUrl: (signal) =>
                new Promise<string | undefined>((resolve) => {
                  signal.addEventListener('abort', () => resolve(undefined), { once: true })
                  void pasted.then(resolve)
                }),
              signal: controller.signal,
            })
          : await waitForHubCallback(authorization, arrived, pasted, controller.signal)
        await completeMcpSignIn({ ...signIn, authorization, response })
        item.status = 'done'
        settle(item)
        onChange()
        onDone?.()
      } catch (error) {
        item.status = 'failed'
        item.error =
          error instanceof McpSignInCancelledError ? (item.error ?? 'The sign-in was cancelled.') : describe(error)
        settle(item)
        onChange()
      } finally {
        clearTimeout(item.timer)
      }
    })()

    return { id, authorizationUrl: authorization.authorizationUrl, redirectUrl, mode }
  }

  /**
   * The provider's redirect, forwarded by the hub: hands it to the sign-in its `state` belongs to and waits
   * until the code is exchanged, so the page the browser lands on can say how it went.
   */
  async function receive(
    params: CallbackParams,
  ): Promise<{ ok: true; name: string; serverUrl: string } | { ok: false; error: string }> {
    const state = params.state ?? ''
    const entry = state
      ? [...pending.values()].find((item) => item.mode === 'callback' && item.authorization.state === state)
      : undefined
    if (!entry) {
      return { ok: false, error: 'This sign-in is no longer waiting. Start it again from Agent Desk.' }
    }
    if (entry.status === 'pending') {
      if (params.error) entry.arrive(new Error(params.errorDescription || params.error))
      else if (!params.code) entry.arrive(new Error('The provider sent no authorization code.'))
      else entry.arrive({ code: params.code, state, ...(params.iss ? { iss: params.iss } : {}) })
    }
    await entry.done
    return entry.status === 'done'
      ? { ok: true, name: entry.name, serverUrl: entry.serverUrl }
      : { ok: false, error: entry.error ?? 'The sign-in failed.' }
  }

  /** The redirect URL the user pasted from the browser address bar. */
  function paste(id: string, raw: string): { ok: true } | { error: string } {
    const item = pending.get(id)
    if (!item) return { error: 'That sign-in is no longer waiting. Start it again.' }
    try {
      // Checked here, so a mistyped URL gets a message rather than failing the whole sign-in.
      responseFromRedirectUrl(raw, item.authorization)
    } catch (error) {
      return { error: describe(error) }
    }
    item.paste(raw)
    return { ok: true }
  }

  function status(id: string): SignInStatus | { error: string } {
    const item = pending.get(id)
    if (!item) return { error: 'That sign-in is no longer waiting.' }
    if (item.status === 'done') return { state: 'done' }
    if (item.status === 'failed') return { state: 'failed', error: item.error ?? 'The sign-in failed.' }
    return {
      state: 'pending',
      authorizationUrl: item.authorization.authorizationUrl,
      redirectUrl: item.authorization.redirectUrl,
      mode: item.mode,
    }
  }

  function cancel(id: string) {
    const item = pending.get(id)
    if (!item) return
    item.error = 'The sign-in was cancelled.'
    item.status = 'failed'
    item.abort()
  }

  /** Deletes the stored tokens of a server, as `pi mcp logout` does. */
  function signOut(cwd: string, name: string): { ok: true } | { error: string } {
    const target = oauthUrlOf(configOf(cwd, name))
    if ('error' in target) return target
    return credentials.remove(name, target.url) ? { ok: true } : { error: `No stored credentials for "${name}".` }
  }

  /** Whether tokens are stored; never returns them. */
  function signedIn(cwd: string, name: string): boolean {
    const target = oauthUrlOf(configOf(cwd, name))
    return 'url' in target && Boolean(credentials.tokens(name, target.url))
  }

  return { start, receive, paste, status, cancel, signOut, signedIn }
}

/**
 * The authorization response of a sign-in through the hub: whichever comes first of the forwarded redirect
 * and a pasted address bar (still accepted, in case a browser could not reach the hub). An error the
 * provider reported, an empty paste, or `signal` ends the wait.
 */
async function waitForHubCallback(
  authorization: McpSignInRedirect,
  arrived: Promise<McpAuthorizationResponse | Error>,
  pasted: Promise<string | undefined>,
  signal: AbortSignal,
): Promise<McpAuthorizationResponse> {
  const aborted = new Promise<never>((_, reject) => {
    if (signal.aborted) reject(new McpSignInCancelledError())
    signal.addEventListener('abort', () => reject(new McpSignInCancelledError()), { once: true })
  })
  const fromPaste = pasted.then((raw) => {
    if (!raw) throw new McpSignInCancelledError()
    return responseFromRedirectUrl(raw, authorization)
  })
  const fromHub = arrived.then((response) => {
    if (response instanceof Error) throw response
    return response
  })
  return Promise.race([fromHub, fromPaste, aborted])
}

function describe(error: unknown) {
  return error instanceof Error ? error.message : String(error)
}
