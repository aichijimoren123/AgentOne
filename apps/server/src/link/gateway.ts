import { randomBytes } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import type { Server, ServerWebSocket } from 'bun'
import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { streamSSE } from 'hono/streaming'
import { isLocalRequest, type AdminCodeNotice } from '../auth/admin.ts'
import { callbackPage } from '../http/oauth-callback-page.ts'
import { mountAccountAuth, type AuthEnv, type PasswordResetNotice } from '../auth/account-auth.ts'
import { countUsers } from '../auth/account-store.ts'
import { formatPairingCode, generatePairingCode, normalizePairingCode } from '../auth/device-store.ts'
import { hashesEqual, sha256 } from '../db/ids.ts'
import { openHubDatabase } from '../db/database.ts'
import { readJsonBody } from '../http/body.ts'
import { allowedOrigins } from '../http/ports.ts'
import { createHub, createRooms } from '../events/hub.ts'
import {
  BIN_BODY,
  BIN_CHUNK,
  BODY_CHUNK_BYTES,
  CLOSE_REMOVED,
  CLOSE_REPLACED,
  decodeBinaryFrame,
  decodeFrame,
  DEVICE_HEADER,
  encodeBinaryFrame,
  encodeDevice,
  encodeFrame,
  FORWARDED_REQUEST_HEADERS,
  FORWARDED_RESPONSE_HEADERS,
  LINK_CAPS,
  MAX_INFLIGHT,
  BODY_WINDOW_BYTES,
  MAX_REQUEST_BODY,
  pickHeaders,
  type HubFrame,
  type LinkCap,
  type TerminalFrame,
} from './protocol.ts'
import { createPusher, isPushKind, type PushMessage } from '../push/push.ts'
import {
  GITHUB_HEADER,
  createGitHubAccounts,
  encodeAccountToken,
  mountGitHubAccountRoutes,
  readsGitHub,
  type GitHubAppConfig,
} from '../github/account.ts'
import type { GitHubFetch } from '../github/github-api.ts'
import { createSecretBox } from '../github/secret-box.ts'
import {
  clearPendingBindCodes,
  consumeBindCodeAndCreateTerminal,
  createTerminal,
  deleteTerminal,
  findTerminalByToken,
  getTerminal,
  issueBindCode,
  listTerminals,
  renameTerminal,
  touchTerminal,
  type TerminalRecord,
} from './terminal-store.ts'
import { VERSION, type AuthSessionDTO, type DeviceDTO, type UserDTO } from '../types.ts'
import { deskEnv } from '../desk-env.ts'

/**
 * The hub: the one address phones and browsers use. It authenticates accounts, sends Web Push,
 * keeps the list of bound hosts per user, and forwards `/api/terminals/:id/*` to a terminal's
 * `/api/*` over the WebSocket that terminal keeps open. Chats live on the terminals; nothing of
 * them is stored here.
 */

const JOIN_TTL_MS = 10 * 60 * 1000
const MAX_JOIN_REQUESTS = 10
const MAX_JOIN_FAILURES = 10
const MAX_BIND_FAILURES = 10
/** A terminal that does not answer a request's head in this long is treated as stuck. */
const HEAD_TIMEOUT_MS = 120_000

const WEB_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
}

/** Where a terminal takes the files and images of a message (`chat/routes.ts`). */
const UPLOAD_PATH = '/api/uploads'

export type JoinNotice = { label: string; platform: string }

export type GatewayOptions = {
  dataDir: string
  publicUrl?: string
  bindTtlMs?: number
  onAdminCode?: (notice: AdminCodeNotice) => void
  onPasswordResetCode?: (notice: PasswordResetNotice) => void
  /** A terminal asked to join via legacy `terminal join` without `--code`. */
  onJoinRequest?: (notice: JoinNotice) => void
  /** Built web app to serve (`apps/web/dist`), so the hub works without the Vite dev server. */
  webDir?: string
  /** Tests: see every notification a terminal sends up. */
  onNotify?: (message: PushMessage) => void
  /** Calls GitHub for accounts' GitHub links. Tests pass a fake. */
  githubFetch?: GitHubFetch
  /** The GitHub App accounts link with; undefined reads `AGENT_DESK_GITHUB_APP_*`. */
  githubApp?: GitHubAppConfig | null
}

type LinkData = { terminalId: string }

/** One forwarded request. It leaves `link.pending` exactly once, through `settle`. */
type Pending = {
  /** Resolves the browser's response (the head). Later calls do nothing. */
  head: (response: Response) => void
  /** The terminal has this much of the body: tells the browser session that sent it, if it asked. */
  received: (bytes: number) => void
  /** The response body, once the head arrived. */
  controller: ReadableStreamDefaultController<Uint8Array> | null
  /** The browser went away (or the hub gave up): tell the terminal to stop. */
  cancel: () => void
  /** Removes it from the link and drops its timers and listeners. False if it was already gone. */
  settle: () => boolean
}

type Link = {
  terminalId: string
  ws: ServerWebSocket<LinkData>
  pending: Map<string, Pending>
  caps: Set<LinkCap>
  /** Bodies held back until the socket has room again, or is gone. */
  waiting: Set<() => void>
}

type JoinRequest = {
  id: string
  secretHash: string
  codeHash: string
  label: string
  platform: string
  version: string
  expiresAt: number
  approved: { terminalId: string; token: string } | null
}

export type TerminalDTO = TerminalRecord & { online: boolean; uploadProgress?: boolean }

/** The terminal route the provider's redirect after an MCP sign-in reaches (`MCP_OAUTH_CALLBACK_PATH` there). */
const MCP_CALLBACK_REST = '/plugins/mcp/oauth/callback'

/** Paths under a terminal that take no account cookie: webhook deliveries and the MCP sign-in redirect. */
function isPublicTerminalPath(path: string) {
  const match = /^\/api\/terminals\/[^/]+(\/.*)$/.exec(path)
  if (!match) return false
  return match[1]!.startsWith('/hooks/') || match[1] === MCP_CALLBACK_REST
}

export function createGateway(options: GatewayOptions) {
  const db = openHubDatabase(options.dataDir)
  const events = createHub()
  /** Per browser session: how much of its uploads the terminals have. */
  const uploads = createRooms<{ type: 'upload-progress'; id: string; received: number }>()
  const pusher = createPusher({ db, subject: deskEnv().AGENT_DESK_PUSH_SUBJECT })
  // Accounts live here, so their GitHub links do; hosts get the token on the requests that read GitHub.
  const githubAccounts = createGitHubAccounts({
    db,
    box: createSecretBox(options.dataDir),
    fetch: options.githubFetch,
    ...(options.githubApp !== undefined ? { config: () => options.githubApp ?? null } : {}),
  })
  const links = new Map<string, Link>()
  const joins = new Map<string, JoinRequest>()
  let joinFailures: number[] = []
  let bindFailures: number[] = []
  /** Open responses per browser session (SSE and proxied streams), so revoking a session cuts them. */
  const streams = new Map<string, Set<() => void>>()

  const terminalsChanged = () => events.broadcast({ type: 'terminals' })
  const terminals = (userId: string): TerminalDTO[] =>
    listTerminals(db, userId).map((terminal) => {
      const link = links.get(terminal.id)
      return { ...terminal, online: Boolean(link), uploadProgress: link?.caps.has('upload-progress') }
    })

  function trackStream(sessionId: string | null, close: () => void) {
    if (!sessionId) return () => {}
    let mine = streams.get(sessionId)
    if (!mine) streams.set(sessionId, (mine = new Set()))
    mine.add(close)
    return () => {
      mine.delete(close)
      if (mine.size === 0) streams.delete(sessionId)
    }
  }

  function closeStreams(sessionId: string) {
    // Each close removes itself from the set; Set iteration allows that.
    for (const close of streams.get(sessionId) ?? []) close()
  }

  function send(link: Link, frame: HubFrame): boolean {
    try {
      // 0 is a frame Bun dropped.
      return link.ws.send(encodeFrame(frame)) !== 0
    } catch {
      return false
    }
  }

  /**
   * Passes a request body on while it comes in, no faster than the terminal takes it. False when it could not all be
   * sent. Stops when the request is over early (cancelled, or refused by the terminal). Throws when the browser goes
   * away halfway: the terminal must not take what it has for the whole.
   */
  async function sendBody(link: Link, id: string, body: ReadableStream<Uint8Array>): Promise<boolean> {
    for await (const block of blocks(body)) {
      while (link.ws.readyState === WebSocket.OPEN && link.ws.getBufferedAmount() > BODY_WINDOW_BYTES) {
        await new Promise<void>((resume) => link.waiting.add(resume))
      }
      if (!link.pending.has(id)) return true
      const frame = link.caps.has('bin')
        ? encodeBinaryFrame(BIN_BODY, id, block)
        : encodeFrame({ t: 'body', id, data: Buffer.from(block).toString('base64') })
      try {
        if (link.ws.send(frame) === 0) return false
      } catch {
        return false
      }
    }
    return send(link, { t: 'body-end', id })
  }

  function resumeBodies(link: Link) {
    const waiting = [...link.waiting]
    link.waiting.clear()
    for (const resume of waiting) resume()
  }

  /** Ends a forwarded request: closes its body, or answers with `error` if no head came yet. */
  function finish(pending: Pending, error: { message: string; status: number }) {
    if (!pending.settle()) return
    if (pending.controller) {
      try {
        pending.controller.close()
      } catch {
        // The browser already stopped reading.
      }
    } else {
      pending.head(Response.json({ error: error.message }, error.status))
    }
  }

  /** Ends everything in flight on a link that went away. */
  function failPending(link: Link, reason: string) {
    for (const pending of link.pending.values()) finish(pending, { message: reason, status: 502 })
  }

  /** Sends one HTTP request to a terminal and resolves with its (possibly streaming) response. */
  async function forward(
    terminalId: string,
    request: Request,
    path: string,
    device: DeviceDTO | null,
    userId?: string,
  ) {
    const terminal = getTerminal(db, terminalId, userId)
    if (!terminal) return Response.json({ error: 'Terminal not found.' }, 404)
    if (!links.has(terminalId)) return Response.json({ error: `${terminal.label} is offline.` }, 503)

    const startedAt = performance.now()
    let receivedAt = startedAt
    const { body } = request
    // One that does not say its size is counted, and refused, by the terminal.
    if (Number(request.headers.get('content-length')) > MAX_REQUEST_BODY) {
      return Response.json({ error: 'That request is too large.' }, 413)
    }
    // The account's GitHub token, only on requests that read GitHub and never kept by the host
    // (docs/plan/github.md §4.4). Read before the link is checked again: renewing it may wait on GitHub.
    const account = userId && readsGitHub(path) ? await githubAccounts.token(userId).catch(() => null) : null
    if (request.signal.aborted) return Response.json({ error: 'The request was cancelled.' }, 499)

    // Re-read after waiting for the token: the terminal may have disconnected or reconnected meanwhile.
    const link = links.get(terminalId)
    if (!link) return Response.json({ error: `${terminal.label} is offline.` }, 503)
    if (link.pending.size >= MAX_INFLIGHT) {
      return Response.json(
        { error: `${terminal.label} is overloaded; retry later.` },
        { status: 503, headers: { 'retry-after': '1' } },
      )
    }

    const headers = pickHeaders(request.headers, FORWARDED_REQUEST_HEADERS)
    if (path.startsWith('/api/hooks/')) {
      // Webhook deliveries: the terminal checks the signature, which may sit in any header.
      request.headers.forEach((value, name) => {
        if (!['cookie', 'host', 'connection', DEVICE_HEADER, GITHUB_HEADER].includes(name)) headers[name] = value
      })
    }
    if (device) headers[DEVICE_HEADER] = encodeDevice(device)
    if (account) headers[GITHUB_HEADER] = encodeAccountToken({ ...account, installUrl: githubAccounts.installUrl() })

    const progressId = request.headers.get('x-upload-progress-id')
    const id = randomBytes(9).toString('base64url')
    const response = await new Promise<Response>((resolveResponse) => {
      let answered = false
      let untrack = () => {}
      let timer: ReturnType<typeof setTimeout> | undefined
      /** Started once the whole request is out: a big body may take longer than an answer should. */
      const awaitHead = () => {
        if (answered || !link.pending.has(id)) return
        timer = setTimeout(() => {
          if (links.get(terminalId) === link) send(link, { t: 'cancel', id })
          finish(pending, { message: `${terminal.label} did not answer in time.`, status: 504 })
        }, HEAD_TIMEOUT_MS)
      }
      const onAbort = () => pending.cancel()
      const pending: Pending = {
        controller: null,
        head: (response) => {
          if (answered) return
          answered = true
          clearTimeout(timer)
          resolveResponse(response)
        },
        received: (bytes) => {
          if (device && progressId)
            uploads.publish(device.id, { type: 'upload-progress', id: progressId, received: bytes })
        },
        settle: () => {
          if (!link.pending.delete(id)) return false
          clearTimeout(timer)
          untrack()
          request.signal.removeEventListener('abort', onAbort)
          return true
        },
        cancel: () => {
          if (!link.pending.has(id)) return
          if (links.get(terminalId) === link) send(link, { t: 'cancel', id })
          finish(pending, { message: 'The request was cancelled.', status: 502 })
        },
      }
      link.pending.set(id, pending)
      untrack = trackStream(device?.id ?? null, () => pending.cancel())
      request.signal.addEventListener('abort', onAbort, { once: true })

      const offline = () => finish(pending, { message: `${terminal.label} went offline.`, status: 502 })
      if (!send(link, { t: 'req', id, method: request.method, path, headers, hasBody: body !== null })) offline()
      else if (!body) awaitHead()
      else {
        void sendBody(link, id, body).then((sent) => {
          receivedAt = performance.now()
          if (sent) awaitHead()
          else offline()
        }, pending.cancel)
      }
    })
    // An upload crosses two lines at once, browser to hub and hub to terminal. Say when the first was done and how
    // much longer the second took: DevTools shows it, and `uploadImage` logs it.
    if (path === UPLOAD_PATH && body) {
      const receive = Math.round(receivedAt - startedAt)
      const relay = Math.round(performance.now() - receivedAt)
      response.headers.set('server-timing', `hub-receive;dur=${receive}, hub-relay;dur=${relay}`)
    }
    return response
  }

  function enqueueChunk(link: Link, id: string, bytes: Uint8Array) {
    const pending = link.pending.get(id)
    try {
      pending?.controller?.enqueue(bytes)
    } catch {
      // The browser stopped reading; its cancel already told the terminal.
    }
  }

  function onFrame(link: Link, frame: TerminalFrame) {
    switch (frame.t) {
      case 'hello':
        link.caps = new Set(frame.caps ?? [])
        send(link, { t: 'hello', caps: [...LINK_CAPS] })
        touchTerminal(db, link.terminalId, {
          platform: String(frame.platform).slice(0, 40),
          version: String(frame.version).slice(0, 40),
        })
        terminalsChanged()
        return
      case 'ping':
        send(link, { t: 'pong' })
        touchTerminal(db, link.terminalId)
        return
      case 'notify': {
        const message: PushMessage = {
          // A terminal older than this change sends no kind; it only ever told the user about a wake.
          kind: isPushKind(frame.kind) ? frame.kind : 'wake',
          title: String(frame.title ?? '').slice(0, 200),
          body: String(frame.body ?? '').slice(0, 500),
          sessionId: typeof frame.sessionId === 'string' ? frame.sessionId : undefined,
          tag: typeof frame.tag === 'string' ? frame.tag : undefined,
          terminalId: link.terminalId,
        }
        options.onNotify?.(message)
        const ownerId = getTerminal(db, link.terminalId)?.userId
        if (ownerId) {
          void pusher.notify(message, undefined, ownerId).catch((error: unknown) => console.error('push failed', error))
        }
        return
      }
      case 'upload-progress':
        link.pending.get(frame.id)?.received(frame.received)
        return
      case 'res': {
        const pending = link.pending.get(frame.id)
        if (!pending || pending.controller) return
        const stream = new ReadableStream<Uint8Array>({
          start(controller) {
            pending.controller = controller
          },
          cancel() {
            pending.cancel()
          },
        })
        const headers = new Headers()
        for (const name of FORWARDED_RESPONSE_HEADERS) {
          const value = frame.headers?.[name]
          if (typeof value === 'string') headers.set(name, value)
        }
        const status = Number.isInteger(frame.status) && frame.status >= 200 && frame.status <= 599 ? frame.status : 502
        const empty = status === 204 || status === 304
        const body = empty ? null : frame.enc === 'gzip' ? stream.pipeThrough(new DecompressionStream('gzip')) : stream
        pending.head(new Response(body, { status, headers }))
        if (empty) pending.settle()
        return
      }
      case 'chunk':
        enqueueChunk(link, frame.id, new Uint8Array(Buffer.from(frame.data, 'base64')))
        return
      case 'end': {
        const pending = link.pending.get(frame.id)
        if (pending) finish(pending, { message: frame.error || 'The terminal could not answer.', status: 502 })
        return
      }
    }
  }

  const websocket = {
    idleTimeout: 60,
    maxPayloadLength: 4 * 1024 * 1024,
    open(ws: ServerWebSocket<LinkData>) {
      const { terminalId } = ws.data
      const previous = links.get(terminalId)
      if (previous) {
        failPending(previous, 'The terminal reconnected.')
        resumeBodies(previous)
        previous.ws.close(CLOSE_REPLACED, 'replaced by a newer connection')
      }
      links.set(terminalId, { terminalId, ws, pending: new Map(), caps: new Set(), waiting: new Set() })
      touchTerminal(db, terminalId)
      terminalsChanged()
    },
    drain(ws: ServerWebSocket<LinkData>) {
      const link = links.get(ws.data.terminalId)
      if (link?.ws === ws) resumeBodies(link)
    },
    message(ws: ServerWebSocket<LinkData>, raw: string | Buffer) {
      const link = links.get(ws.data.terminalId)
      if (!link || link.ws !== ws) return
      if (typeof raw !== 'string') {
        const bin = decodeBinaryFrame(raw)
        if (bin?.kind === BIN_CHUNK) enqueueChunk(link, bin.id, bin.payload.slice())
        return
      }
      const frame = decodeFrame<TerminalFrame>(raw)
      if (frame) onFrame(link, frame)
    },
    close(ws: ServerWebSocket<LinkData>) {
      const link = links.get(ws.data.terminalId)
      if (!link || link.ws !== ws) return
      links.delete(ws.data.terminalId)
      failPending(link, 'The terminal went offline.')
      resumeBodies(link)
      terminalsChanged()
    },
  }

  const app = new Hono<AuthEnv>()
  const origins = allowedOrigins()
  app.use('*', cors({ origin: origins, credentials: true }))
  app.onError((error, c) => {
    console.error(error)
    return c.json({ error: 'Something went wrong on the hub.' }, 500)
  })

  const profile = (c: Context, user: UserDTO, session: AuthSessionDTO, device: DeviceDTO) => ({
    user,
    session,
    device,
    version: VERSION,
    mode: 'hub' as const,
    local: isLocalRequest(c),
    ...(options.publicUrl ? { publicUrl: options.publicUrl } : {}),
    terminals: terminals(user.id),
  })

  mountAccountAuth(app, {
    db,
    pusher,
    mode: 'hub',
    publicUrl: options.publicUrl,
    sessionsChanged: () => events.broadcast({ type: 'devices' }),
    onTerminalsAbsorbed: () => terminalsChanged(),
    closeStreams,
    onPasswordResetCode: options.onPasswordResetCode,
    profile,
    // Terminals linking, webhook deliveries, and an MCP provider's redirect after a sign-in (no account cookie).
    isPublic: (path) => path.startsWith('/api/link/') || isPublicTerminalPath(path),
  })

  mountGitHubAccountRoutes(app, githubAccounts, { publicUrl: options.publicUrl })

  app.get('/api/health', (c) => c.json({ ok: true, service: 'agent-desk', mode: 'hub', version: VERSION }))

  /**
   * Primary host-bind flow (hub-initiated): logged-in user generates a short-lived one-time code
   * and copies the CLI command (`--code`) to run on the target machine.
   */
  app.post('/api/terminals/bind-code', async (c) => {
    const body = await readJsonBody(c)
    const label = cleanText(body?.label, 60)
    const issued = issueBindCode(db, {
      userId: c.get('user').id,
      label,
      ttlMs: options.bindTtlMs,
    })
    const hubUrl = resolveBindHubUrl(c, options.publicUrl)
    return c.json(
      {
        id: issued.id,
        code: issued.code,
        expiresAt: issued.expiresAt,
        hubUrl,
        command: `bun apps/server/src/index.ts terminal join ${hubUrl} --code ${issued.code}`,
      },
      201,
    )
  })

  /** Machine exchanges a one-time bind code for a long-lived terminal credential owned by the code's user. */
  app.post('/api/link/bind', async (c) => {
    if (c.req.header('origin')) return c.json({ error: 'Terminals bind from the command line.' }, 403)
    const body = await readJsonBody(c)
    const code = typeof body?.code === 'string' ? body.code : ''
    if (!code.trim()) return c.json({ error: 'Send a bind code.' }, 400)

    const now = Date.now()
    const windowMs = options.bindTtlMs ?? JOIN_TTL_MS
    bindFailures = bindFailures.filter((at) => at > now - windowMs)
    if (bindFailures.length >= MAX_BIND_FAILURES) {
      clearPendingBindCodes(db)
      bindFailures = []
      return c.json({ error: 'Too many wrong codes. Generate a new bind code on the hub.' }, 429)
    }

    const token = randomBytes(32).toString('base64url')
    const bound = consumeBindCodeAndCreateTerminal(db, {
      code,
      label: cleanText(body?.label, 60) ?? 'Terminal',
      platform: cleanText(body?.platform, 40) ?? '',
      version: cleanText(body?.version, 40) ?? '',
      token,
      now,
    })
    if (!bound) {
      bindFailures.push(now)
      if (bindFailures.length >= MAX_BIND_FAILURES) {
        clearPendingBindCodes(db)
        bindFailures = []
        return c.json({ error: 'Too many wrong codes. Generate a new bind code on the hub.' }, 429)
      }
      return c.json({ error: 'Invalid or expired bind code.' }, 401)
    }

    terminalsChanged()
    return c.json(
      {
        terminalId: bound.terminal.id,
        token,
        label: bound.terminal.label,
      },
      201,
    )
  })

  // Legacy fallback: terminal prints a code, logged-in owner enters it in the hub.
  app.post('/api/link/requests', async (c) => {
    if (c.req.header('origin')) return c.json({ error: 'Terminals join from the command line.' }, 403)
    const body = await readJsonBody(c)
    const secret = typeof body?.secret === 'string' ? body.secret : ''
    if (secret.length < 24) return c.json({ error: 'Send a secret of at least 24 characters.' }, 400)
    pruneJoins()
    if (joins.size >= MAX_JOIN_REQUESTS)
      return c.json({ error: 'Too many terminals are waiting to join. Try again later.' }, 429)
    const raw = generatePairingCode()
    const request: JoinRequest = {
      id: randomBytes(9).toString('base64url'),
      secretHash: sha256(secret),
      codeHash: sha256(raw),
      label: cleanText(body?.label, 60) ?? 'Terminal',
      platform: cleanText(body?.platform, 40) ?? '',
      version: cleanText(body?.version, 40) ?? '',
      expiresAt: Date.now() + JOIN_TTL_MS,
      approved: null,
    }
    joins.set(request.id, request)
    options.onJoinRequest?.({ label: request.label, platform: request.platform })
    return c.json({ id: request.id, code: formatPairingCode(raw), expiresAt: request.expiresAt }, 201)
  })

  app.post('/api/link/requests/:id/claim', async (c) => {
    const request = joins.get(c.req.param('id'))
    const body = await readJsonBody(c)
    const secret = typeof body?.secret === 'string' ? body.secret : ''
    if (!request || !hashesEqual(sha256(secret), request.secretHash))
      return c.json({ error: 'No such join request.' }, 404)
    if (request.approved) {
      joins.delete(request.id)
      return c.json({ terminalId: request.approved.terminalId, token: request.approved.token })
    }
    if (request.expiresAt <= Date.now()) {
      joins.delete(request.id)
      return c.json({ error: 'The join code expired. Run join again.' }, 410)
    }
    return c.json({ status: 'pending', expiresAt: request.expiresAt }, 202)
  })

  app.get('/api/terminals', (c) => c.json({ terminals: terminals(c.get('user').id) }))

  /** Legacy fallback: approves a waiting terminal by the code its screen shows, owned by the signed-in user. */
  app.post('/api/terminals', async (c) => {
    const body = await readJsonBody(c)
    const code = typeof body?.code === 'string' ? normalizePairingCode(body.code) : ''
    pruneJoins()
    const now = Date.now()
    joinFailures = joinFailures.filter((at) => at > now - JOIN_TTL_MS)
    const request = code
      ? [...joins.values()].find((item) => !item.approved && hashesEqual(sha256(code), item.codeHash))
      : undefined
    if (!request) {
      joinFailures.push(now)
      if (joinFailures.length >= MAX_JOIN_FAILURES) {
        joins.clear()
        joinFailures = []
        return c.json({ error: 'Too many wrong codes. Run join again on the terminal.' }, 400)
      }
      return c.json({ error: 'That code does not match a terminal waiting to join.' }, 400)
    }
    const token = randomBytes(32).toString('base64url')
    const label = cleanText(body?.label, 60) ?? request.label
    const terminal = createTerminal(db, {
      userId: c.get('user').id,
      label,
      platform: request.platform,
      version: request.version,
      token,
    })
    request.approved = { terminalId: terminal.id, token }
    terminalsChanged()
    return c.json({ terminal: { ...terminal, online: false } }, 201)
  })

  app.patch('/api/terminals/:id', async (c) => {
    const body = await readJsonBody(c)
    const label = cleanText(body?.label, 60)
    if (!label) return c.json({ error: 'Give the terminal a name.' }, 400)
    const terminal = renameTerminal(db, c.req.param('id'), label, c.get('user').id)
    if (!terminal) return c.json({ error: 'Terminal not found.' }, 404)
    terminalsChanged()
    return c.json({ terminal: { ...terminal, online: links.has(terminal.id) } })
  })

  app.delete('/api/terminals/:id', (c) => {
    const id = c.req.param('id') ?? ''
    if (!deleteTerminal(db, id, c.get('user').id)) return c.json({ error: 'Terminal not found.' }, 404)
    const link = links.get(id)
    if (link) {
      links.delete(id)
      failPending(link, 'The terminal was removed.')
      link.ws.close(CLOSE_REMOVED, 'removed from the hub')
    }
    terminalsChanged()
    return c.json({ ok: true })
  })

  /** Everything a terminal serves, under its id. */
  app.all('/api/terminals/:id/*', async (c) => {
    const id = c.req.param('id')
    const url = new URL(c.req.url)
    const match = /^\/api\/terminals\/[^/]+(\/.*)$/.exec(url.pathname)
    if (!match) return c.json({ error: 'Not found.' }, 404)
    const rest = match[1]!
    const path = `/api${rest}${url.search}`
    if (rest === MCP_CALLBACK_REST) {
      // A browser lands here from the provider, so answer with a page, not JSON, when the host cannot.
      const terminal = getTerminal(db, id)
      if (!terminal)
        return callbackPage({ ok: false, title: 'Could not connect', message: 'That host is not on this hub.' }, 404)
      if (!links.has(id)) {
        return callbackPage(
          {
            ok: false,
            title: 'Could not connect',
            message: `${terminal.label} is offline. Start it, then connect again from Agent Desk.`,
          },
          503,
        )
      }
      return forward(id, c.req.raw, path, null)
    }
    const isHook = rest.startsWith('/hooks/')
    return forward(id, c.req.raw, path, isHook ? null : c.get('device'), isHook ? undefined : c.get('user').id)
  })

  /** Sessions and hosts changing, and this session's uploads; chats come from each terminal's own stream. */
  app.get('/api/events', (c) => {
    const sessionId = c.get('session').id
    return streamSSE(c, async (stream) => {
      let open = true
      const closed = new Promise<void>((done) => stream.onAbort(() => ((open = false), done())))
      const untrack = trackStream(sessionId, () => stream.abort())
      let chain = Promise.resolve()
      const write = (event: string, data: string) => {
        chain = chain
          .then(() => (open ? stream.writeSSE({ event, data }) : undefined))
          .catch(() => {
            open = false
          })
        return chain
      }
      const firstWrite = write('hello', '{}')
      const emit = (event: { type: string }) => void write(event.type, JSON.stringify(event))
      const unsubscribe = events.subscribeGlobal(emit)
      const unsubscribeUploads = uploads.subscribe(sessionId, emit)
      try {
        await firstWrite
        while (open) {
          await Promise.race([Bun.sleep(15_000), closed])
          if (open) await write('ping', '{}')
        }
      } finally {
        unsubscribe()
        unsubscribeUploads()
        untrack()
      }
    })
  })

  app.notFound((c) =>
    c.req.path.startsWith('/api/') || c.req.path.startsWith('/auth/')
      ? c.json({ error: 'Not found.' }, 404)
      : serveWeb(c.req.path),
  )

  function serveWeb(path: string) {
    const root = options.webDir ? resolve(options.webDir) : null
    if (!root || !existsSync(join(root, 'index.html'))) {
      return new Response(
        'Agent Desk hub. Build the web app (bun run --filter @agent-desk/web build) to serve it here.',
        { status: 404 },
      )
    }
    const file = resolve(root, `.${normalize(decodeURIComponent(path))}`)
    if (file.startsWith(root + sep) && existsSync(file) && statSync(file).isFile()) {
      // Explicit types: a service worker only registers when served as JavaScript.
      const type = WEB_TYPES[extname(file).toLowerCase()] ?? Bun.file(file).type
      const cache = file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache'
      return new Response(Bun.file(file), { headers: { 'content-type': type, 'cache-control': cache } })
    }
    return new Response(Bun.file(join(root, 'index.html')), {
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-cache' },
    })
  }

  function pruneJoins() {
    const now = Date.now()
    for (const [id, request] of joins) {
      // An approved request waits for its claim a little longer than the code lived.
      if (request.expiresAt + (request.approved ? JOIN_TTL_MS : 0) <= now) joins.delete(id)
    }
  }

  /** Bun's fetch handler: the link upgrade first, everything else through Hono. */
  function fetch(request: Request, server: Server<LinkData>) {
    const url = new URL(request.url)
    if (url.pathname === '/api/link') {
      // Browsers cannot open a link; only a terminal with its token can.
      if (request.headers.get('origin')) return new Response('Forbidden', { status: 403 })
      const token = /^Bearer\s+(.+)$/i.exec(request.headers.get('authorization') ?? '')?.[1]?.trim()
      const terminal = token ? findTerminalByToken(db, token) : null
      if (!terminal) return new Response('Unknown terminal', { status: 401 })
      if (!terminal.userId && countUsers(db) > 0) return new Response('Terminal has no owner', { status: 401 })
      if (server.upgrade(request, { data: { terminalId: terminal.id } satisfies LinkData })) return undefined
      return new Response('Expected a WebSocket upgrade', { status: 426 })
    }
    return app.fetch(request, server)
  }

  return {
    app,
    db,
    pusher,
    fetch,
    websocket,
    online: (terminalId: string) => links.has(terminalId),
    close() {
      for (const link of links.values()) {
        failPending(link, 'The hub is shutting down.')
        link.ws.close(1001, 'hub shutting down')
      }
      links.clear()
      db.close()
    },
  }
}

export type Gateway = ReturnType<typeof createGateway>

function isLoopbackHost(host: string) {
  const bare = host
    .replace(/^\[|\]$/g, '')
    .split(':')[0]
    ?.toLowerCase()
  return bare === 'localhost' || bare === '127.0.0.1' || bare === '::1'
}

function resolveBindHubUrl(c: Context, configuredPublicUrl?: string) {
  if (configuredPublicUrl) {
    try {
      return new URL(configuredPublicUrl).origin
    } catch {
      // Fall through to request-derived URL.
    }
  }
  const forwardedHost = c.req.header('x-forwarded-host')?.split(',')[0]?.trim()
  const forwardedProto = c.req.header('x-forwarded-proto')?.split(',')[0]?.trim()
  if (forwardedHost && !isLoopbackHost(forwardedHost)) {
    const proto = forwardedProto || (c.req.url.startsWith('https://') ? 'https' : 'http')
    return `${proto}://${forwardedHost}`
  }
  const origin = c.req.header('origin')?.trim()
  if (origin) {
    try {
      const parsed = new URL(origin)
      if (!isLoopbackHost(parsed.hostname)) return parsed.origin
    } catch {
      // Ignore invalid Origin.
    }
  }
  const host = c.req.header('host')?.trim()
  if (host && !isLoopbackHost(host)) {
    const proto = forwardedProto || (c.req.url.startsWith('https://') ? 'https' : 'http')
    return `${proto}://${host}`
  }
  return 'https://xbots.now'
}

function cleanText(value: unknown, max: number) {
  if (typeof value !== 'string') return null
  const text = value.trim().slice(0, max)
  return text || null
}

/**
 * A body in blocks of `BODY_CHUNK_BYTES`, whatever sizes it comes in: a phone's may be a kilobyte each. Every block is
 * the same memory, so be done with one before asking for the next.
 */
async function* blocks(body: ReadableStream<Uint8Array>) {
  const block = new Uint8Array(BODY_CHUNK_BYTES)
  let filled = 0
  for await (let bytes of body) {
    while (bytes.length > 0) {
      const part = bytes.subarray(0, block.length - filled)
      block.set(part, filled)
      filled += part.length
      bytes = bytes.subarray(part.length)
      if (filled < block.length) continue
      yield block
      filled = 0
    }
  }
  if (filled > 0) yield block.subarray(0, filled)
}
