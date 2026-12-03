import { randomBytes } from 'node:crypto'
import { existsSync, statSync } from 'node:fs'
import { extname, join, normalize, resolve, sep } from 'node:path'
import type { Server, ServerWebSocket } from 'bun'
import { Hono, type Context } from 'hono'
import { cors } from 'hono/cors'
import { streamSSE } from 'hono/streaming'
import { createAdminGate, isLocalRequest, type AdminCodeNotice } from '../auth/admin.ts'
import { formatPairingCode, generatePairingCode, issuePairingCode, normalizePairingCode } from '../auth/device-store.ts'
import { hashesEqual, sha256 } from '../db/ids.ts'
import { openHubDatabase } from '../db/database.ts'
import { mountDeviceAuth, type DeviceEnv } from '../auth/device-auth.ts'
import { readJsonBody } from '../http/body.ts'
import { allowedOrigins } from '../http/ports.ts'
import { createHub } from '../events/hub.ts'
import {
  base64Chunks,
  CLOSE_REMOVED,
  CLOSE_REPLACED,
  decodeFrame,
  DEVICE_HEADER,
  encodeDevice,
  encodeFrame,
  FORWARDED_REQUEST_HEADERS,
  FORWARDED_RESPONSE_HEADERS,
  pickHeaders,
  type HubFrame,
  type TerminalFrame,
} from './protocol.ts'
import { createPusher, type PushMessage } from '../push/push.ts'
import {
  createTerminal,
  deleteTerminal,
  findTerminalByToken,
  getTerminal,
  listTerminals,
  renameTerminal,
  touchTerminal,
  type TerminalRecord,
} from './terminal-store.ts'
import { VERSION, type DeviceDTO } from '../types.ts'
import { deskEnv } from '../desk-env.ts'

/**
 * The hub: the one address phones and browsers use. It pairs browsers, sends Web Push, keeps the
 * list of joined terminals, and forwards `/api/terminals/:id/*` to a terminal's `/api/*` over the
 * WebSocket that terminal keeps open. Chats live on the terminals; nothing of them is stored here.
 */

const JOIN_TTL_MS = 10 * 60 * 1000
const MAX_JOIN_REQUESTS = 10
const MAX_JOIN_FAILURES = 10
const MAX_REQUEST_BODY = 64 * 1024 * 1024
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

export type JoinNotice = { label: string; platform: string }

export type GatewayOptions = {
  dataDir: string
  pairingTtlMs?: number
  onPairingCode?: (code: string) => void
  onAdminCode?: (notice: AdminCodeNotice) => void
  /** A terminal asked to join (its code is shown only on that terminal). */
  onJoinRequest?: (notice: JoinNotice) => void
  /** Built web app to serve (`apps/web/dist`), so the hub works without the Vite dev server. */
  webDir?: string
  /** Tests: see every notification a terminal sends up. */
  onNotify?: (message: PushMessage) => void
}

type LinkData = { terminalId: string }

/** One forwarded request. It leaves `link.pending` exactly once, through `settle`. */
type Pending = {
  /** Resolves the browser's response (the head). Later calls do nothing. */
  head: (response: Response) => void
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

export type TerminalDTO = TerminalRecord & { online: boolean }

export function createGateway(options: GatewayOptions) {
  const db = openHubDatabase(options.dataDir)
  const events = createHub()
  const pusher = createPusher({ db, subject: deskEnv().AGENT_DESK_PUSH_SUBJECT })
  const admin = createAdminGate({ onCode: (notice) => options.onAdminCode?.(notice) })
  const links = new Map<string, Link>()
  const joins = new Map<string, JoinRequest>()
  let joinFailures: number[] = []
  /** Open responses per device (SSE and proxied streams), so revoking a device cuts them. */
  const streams = new Map<string, Set<() => void>>()

  let pairingCode = ''
  const rotatePairingCode = () => {
    pairingCode = issuePairingCode(db, options.pairingTtlMs ?? 10 * 60 * 1000)
    options.onPairingCode?.(pairingCode)
    return pairingCode
  }
  rotatePairingCode()

  const terminalsChanged = () => events.broadcast({ type: 'terminals' })
  const terminals = (): TerminalDTO[] =>
    listTerminals(db).map((terminal) => ({ ...terminal, online: links.has(terminal.id) }))

  function trackStream(deviceId: string | null, close: () => void) {
    if (!deviceId) return () => {}
    let mine = streams.get(deviceId)
    if (!mine) streams.set(deviceId, (mine = new Set()))
    mine.add(close)
    return () => {
      mine.delete(close)
      if (mine.size === 0) streams.delete(deviceId)
    }
  }

  function closeStreams(deviceId: string) {
    // Each close removes itself from the set; Set iteration allows that.
    for (const close of streams.get(deviceId) ?? []) close()
  }

  function send(link: Link, frame: HubFrame) {
    link.ws.send(encodeFrame(frame))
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
  async function forward(terminalId: string, request: Request, path: string, device: DeviceDTO | null) {
    const link = links.get(terminalId)
    const terminal = getTerminal(db, terminalId)
    if (!terminal) return Response.json({ error: 'Terminal not found.' }, 404)
    if (!link) return Response.json({ error: `${terminal.label} is offline.` }, 503)

    let body: Uint8Array | null = null
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      body = new Uint8Array(await request.arrayBuffer())
      if (body.length > MAX_REQUEST_BODY) return Response.json({ error: 'That request is too large.' }, 413)
      if (body.length === 0) body = null
    }
    const headers = pickHeaders(request.headers, FORWARDED_REQUEST_HEADERS)
    if (path.startsWith('/api/hooks/')) {
      // Webhook deliveries: the terminal checks the signature, which may sit in any header.
      request.headers.forEach((value, name) => {
        if (!['cookie', 'host', 'connection', DEVICE_HEADER].includes(name)) headers[name] = value
      })
    }
    if (device) headers[DEVICE_HEADER] = encodeDevice(device)

    const id = randomBytes(9).toString('base64url')
    return new Promise<Response>((resolveResponse) => {
      let answered = false
      let untrack = () => {}
      const timer = setTimeout(() => {
        if (links.get(terminalId) === link) send(link, { t: 'cancel', id })
        finish(pending, { message: `${terminal.label} did not answer in time.`, status: 504 })
      }, HEAD_TIMEOUT_MS)
      const onAbort = () => pending.cancel()
      const pending: Pending = {
        controller: null,
        head: (response) => {
          if (answered) return
          answered = true
          clearTimeout(timer)
          resolveResponse(response)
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

      send(link, { t: 'req', id, method: request.method, path, headers, hasBody: body !== null })
      if (body) {
        for (const data of base64Chunks(body)) send(link, { t: 'body', id, data })
        send(link, { t: 'body-end', id })
      }
    })
  }

  function onFrame(link: Link, frame: TerminalFrame) {
    switch (frame.t) {
      case 'hello':
        touchTerminal(db, link.terminalId, {
          platform: String(frame.platform).slice(0, 40),
          version: String(frame.version).slice(0, 40),
        })
        terminalsChanged()
        return
      case 'ping':
        link.ws.send(encodeFrame({ t: 'pong' }))
        touchTerminal(db, link.terminalId)
        return
      case 'notify': {
        const message: PushMessage = {
          title: String(frame.title ?? '').slice(0, 200),
          body: String(frame.body ?? '').slice(0, 500),
          sessionId: typeof frame.sessionId === 'string' ? frame.sessionId : undefined,
          tag: typeof frame.tag === 'string' ? frame.tag : undefined,
          terminalId: link.terminalId,
        }
        options.onNotify?.(message)
        void pusher.notify(message).catch((error: unknown) => console.error('push failed', error))
        return
      }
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
        pending.head(new Response(empty ? null : stream, { status, headers }))
        if (empty) pending.settle()
        return
      }
      case 'chunk': {
        const pending = link.pending.get(frame.id)
        try {
          pending?.controller?.enqueue(new Uint8Array(Buffer.from(frame.data, 'base64')))
        } catch {
          // The browser stopped reading; its cancel already told the terminal.
        }
        return
      }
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
        previous.ws.close(CLOSE_REPLACED, 'replaced by a newer connection')
      }
      links.set(terminalId, { terminalId, ws, pending: new Map() })
      touchTerminal(db, terminalId)
      terminalsChanged()
    },
    message(ws: ServerWebSocket<LinkData>, raw: string | Buffer) {
      const link = links.get(ws.data.terminalId)
      if (!link || link.ws !== ws) return
      const frame = decodeFrame<TerminalFrame>(raw)
      if (frame) onFrame(link, frame)
    },
    close(ws: ServerWebSocket<LinkData>) {
      const link = links.get(ws.data.terminalId)
      if (!link || link.ws !== ws) return
      links.delete(ws.data.terminalId)
      failPending(link, 'The terminal went offline.')
      terminalsChanged()
    },
  }

  const app = new Hono<DeviceEnv>()
  const origins = allowedOrigins()
  app.use('*', cors({ origin: origins, credentials: true }))
  app.onError((error, c) => {
    console.error(error)
    return c.json({ error: 'Something went wrong on the hub.' }, 500)
  })

  const profile = (c: Context, device: DeviceDTO) => ({
    device,
    version: VERSION,
    mode: 'hub' as const,
    local: isLocalRequest(c),
    terminals: terminals(),
  })

  mountDeviceAuth(app, {
    db,
    admin,
    pusher,
    rotatePairingCode,
    devicesChanged: () => events.broadcast({ type: 'devices' }),
    closeStreams,
    profile,
    isPublic: (path) => path.startsWith('/api/link/') || /^\/api\/terminals\/[^/]+\/hooks\//.test(path),
  })

  app.get('/api/health', (c) => c.json({ ok: true, service: 'agent-desk', mode: 'hub', version: VERSION }))

  // Joining. The code goes back only to the terminal that asked, so typing it here proves the
  // person at this browser can see that terminal's screen.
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

  app.get('/api/terminals', (c) => c.json({ terminals: terminals() }))

  /** Approves a waiting terminal by the code its screen shows. */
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
        // Someone is guessing: every waiting terminal has to ask again.
        joins.clear()
        joinFailures = []
        return c.json({ error: 'Too many wrong codes. Run join again on the terminal.' }, 400)
      }
      return c.json({ error: 'That code does not match a terminal waiting to join.' }, 400)
    }
    const token = randomBytes(32).toString('base64url')
    const label = cleanText(body?.label, 60) ?? request.label
    const terminal = createTerminal(db, { label, platform: request.platform, version: request.version, token })
    request.approved = { terminalId: terminal.id, token }
    terminalsChanged()
    return c.json({ terminal: { ...terminal, online: false } }, 201)
  })

  app.patch('/api/terminals/:id', async (c) => {
    const body = await readJsonBody(c)
    const label = cleanText(body?.label, 60)
    if (!label) return c.json({ error: 'Give the terminal a name.' }, 400)
    const terminal = renameTerminal(db, c.req.param('id'), label)
    if (!terminal) return c.json({ error: 'Terminal not found.' }, 404)
    terminalsChanged()
    return c.json({ terminal: { ...terminal, online: links.has(terminal.id) } })
  })

  app.delete(
    '/api/terminals/:id',
    admin.require(
      (c) => `Remove the terminal "${getTerminal(db, c.req.param('id') ?? '')?.label ?? 'unknown'}" from this hub`,
    ),
    (c) => {
      const id = c.req.param('id') ?? ''
      if (!deleteTerminal(db, id)) return c.json({ error: 'Terminal not found.' }, 404)
      const link = links.get(id)
      if (link) {
        links.delete(id)
        failPending(link, 'The terminal was removed.')
        link.ws.close(CLOSE_REMOVED, 'removed from the hub')
      }
      terminalsChanged()
      return c.json({ ok: true })
    },
  )

  /** Everything a terminal serves, under its id. */
  app.all('/api/terminals/:id/*', async (c) => {
    const id = c.req.param('id')
    const url = new URL(c.req.url)
    const rest = url.pathname.slice(`/api/terminals/${id}`.length)
    if (!rest.startsWith('/')) return c.json({ error: 'Not found.' }, 404)
    const path = `/api${rest}${url.search}`
    const isHook = rest.startsWith('/hooks/')
    return forward(id, c.req.raw, path, isHook ? null : c.get('device'))
  })

  /** Devices and terminals changing; chats come from each terminal's own stream. */
  app.get('/api/events', (c) => {
    const deviceId = c.get('device').id
    return streamSSE(c, async (stream) => {
      let open = true
      const closed = new Promise<void>((done) => stream.onAbort(() => ((open = false), done())))
      const untrack = trackStream(deviceId, () => stream.abort())
      let chain = Promise.resolve()
      const unsubscribe = events.subscribeGlobal((event) => {
        chain = chain
          .then(() => (open ? stream.writeSSE({ event: event.type, data: JSON.stringify(event) }) : undefined))
          .catch(() => {})
      })
      try {
        await stream.writeSSE({ event: 'hello', data: '{}' })
        while (open) {
          await Promise.race([Bun.sleep(15_000), closed])
          if (open) await stream.writeSSE({ event: 'ping', data: '{}' })
        }
      } finally {
        unsubscribe()
        untrack()
      }
    })
  })

  app.notFound((c) => (c.req.path.startsWith('/api/') ? c.json({ error: 'Not found.' }, 404) : serveWeb(c.req.path)))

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
    getPairingCode: () => pairingCode,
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

function cleanText(value: unknown, max: number) {
  if (typeof value !== 'string') return null
  const text = value.trim().slice(0, max)
  return text || null
}
