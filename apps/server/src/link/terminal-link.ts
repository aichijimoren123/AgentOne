import { randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  BIN_BODY,
  BIN_CHUNK,
  CHUNK_BYTES,
  CLOSE_REMOVED,
  decodeBinaryFrame,
  decodeFrame,
  encodeBinaryFrame,
  encodeFrame,
  FORWARDED_RESPONSE_HEADERS,
  GZIP_MIN_BYTES,
  isCompressibleContentType,
  LINK_CAPS,
  MAX_INFLIGHT,
  MAX_REQUEST_BODY,
  pickHeaders,
  type HubFrame,
  type LinkCap,
  type TerminalFrame,
} from './protocol.ts'
import type { PushMessage } from '../push/push.ts'

/**
 * A terminal's side of the hub link: joining with a code shown on this machine, then one outbound
 * WebSocket that carries the hub's requests to this desk's own HTTP app. Nothing listens on a port.
 */

export type LinkConfig = { hub: string; terminalId: string; token: string }

const CONFIG_FILE = 'link.json'
const BODY_TIMEOUT_MS = 60_000

export function loadLinkConfig(dataDir: string): LinkConfig | null {
  const file = join(dataDir, CONFIG_FILE)
  if (!existsSync(file)) return null
  try {
    const value = JSON.parse(readFileSync(file, 'utf8')) as Partial<LinkConfig>
    if (typeof value.hub !== 'string' || typeof value.terminalId !== 'string' || typeof value.token !== 'string')
      return null
    return { hub: value.hub, terminalId: value.terminalId, token: value.token }
  } catch {
    return null
  }
}

/**
 * The hub's public address that takes an MCP provider's redirect for this terminal
 * (docs/plan/mcp-oauth-hub-callback.md), or null when providers would refuse it: they accept plain http
 * only on loopback, so a hub on a LAN address keeps the paste-back sign-in.
 */
export function mcpOAuthCallbackUrl(config: Pick<LinkConfig, 'hub' | 'terminalId'>): string | null {
  let hub: URL
  try {
    hub = new URL(config.hub)
  } catch {
    return null
  }
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(hub.hostname)
  if (hub.protocol !== 'https:' && !(hub.protocol === 'http:' && loopback)) return null
  return `${hub.origin}/api/terminals/${encodeURIComponent(config.terminalId)}/plugins/mcp/oauth/callback`
}

export function saveLinkConfig(dataDir: string, config: LinkConfig) {
  mkdirSync(dataDir, { recursive: true })
  const file = join(dataDir, CONFIG_FILE)
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`, { mode: 0o600 })
  chmodSync(file, 0o600)
}

/** `https://hub.example.com/` → `https://hub.example.com`. Plain http only for this machine or a private tunnel. */
export function normalizeHubUrl(input: string) {
  const url = new URL(input.includes('://') ? input : `https://${input}`)
  if (url.protocol !== 'https:' && url.protocol !== 'http:') throw new Error('Use an http(s) address for the hub.')
  return url.origin
}

export type BindOptions = {
  hub: string
  code: string
  label: string
  platform: string
  version: string
  signal?: AbortSignal
}

async function postJson<T>(
  url: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<{ response: Response; data: T | null }> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  })
  return { response, data: (await response.json().catch(() => null)) as T | null }
}

/** Exchanges a hub-generated one-time bind code for a long-lived terminal credential. */
export async function bindWithCode(options: BindOptions): Promise<LinkConfig & { label: string }> {
  const hub = normalizeHubUrl(options.hub)
  const { response, data } = await postJson<{ terminalId?: string; token?: string; label?: string; error?: string }>(
    `${hub}/api/link/bind`,
    { code: options.code, label: options.label, platform: options.platform, version: options.version },
    options.signal,
  )
  if (!response.ok || !data?.terminalId || !data.token) {
    throw new Error(data?.error ?? `The hub at ${hub} rejected the bind code (${response.status}).`)
  }
  return { hub, terminalId: data.terminalId, token: data.token, label: data.label ?? options.label }
}

export type JoinOptions = {
  hub: string
  label: string
  platform: string
  version: string
  /** Shows the code on this machine's screen; it is never sent anywhere else. */
  onCode: (code: string, expiresAt: number) => void
  pollMs?: number
  signal?: AbortSignal
}

/** Asks the hub to join and waits until someone types the code into the hub. */
export async function requestJoin(options: JoinOptions): Promise<LinkConfig> {
  const hub = normalizeHubUrl(options.hub)
  const secret = randomBytes(32).toString('base64url')
  const created = await postJson<{ id?: string; code?: string; expiresAt?: number; error?: string }>(
    `${hub}/api/link/requests`,
    { label: options.label, platform: options.platform, version: options.version, secret },
    options.signal,
  )
  if (!created.response.ok || !created.data?.id || !created.data.code) {
    throw new Error(created.data?.error ?? `The hub at ${hub} did not accept the request (${created.response.status}).`)
  }
  options.onCode(created.data.code, created.data.expiresAt ?? Date.now())

  for (;;) {
    await sleep(options.pollMs ?? 2_000, options.signal)
    const claimed = await postJson<{ terminalId?: string; token?: string; error?: string }>(
      `${hub}/api/link/requests/${encodeURIComponent(created.data.id)}/claim`,
      { secret },
      options.signal,
    )
    if (claimed.response.status === 202) continue
    if (claimed.response.ok && claimed.data?.terminalId && claimed.data.token) {
      return { hub, terminalId: claimed.data.terminalId, token: claimed.data.token }
    }
    throw new Error(claimed.data?.error ?? `Joining failed (${claimed.response.status}).`)
  }
}

export type LinkStatus = 'connecting' | 'online' | 'offline' | 'removed' | 'closed'

export type ConnectOptions = {
  hub: string
  token: string
  /** This desk's HTTP app (`app.fetch`), in `link` identity. */
  fetch: (request: Request) => Response | Promise<Response>
  label: string
  platform: string
  version: string
  onStatus?: (status: LinkStatus, detail?: string) => void
  pingMs?: number
  minDelayMs?: number
  maxDelayMs?: number
  /** How long a request body may stand still. */
  bodyTimeoutMs?: number
}

type Inflight = {
  abort: AbortController
  body: Uint8Array[] | null
  bodyBytes: number
  bodyTimer: ReturnType<typeof setTimeout> | null
  head: Extract<HubFrame, { t: 'req' }>
  reader: { cancel: () => Promise<void> } | null
}

/** Keeps a link to the hub open, reconnecting with backoff, until `close()` or the hub removes this terminal. */
export function connectToHub(options: ConnectOptions) {
  const url = `${normalizeHubUrl(options.hub).replace(/^http/, 'ws')}/api/link`
  const pingMs = options.pingMs ?? 20_000
  const minDelay = options.minDelayMs ?? 1_000
  const maxDelay = options.maxDelayMs ?? 30_000
  const bodyTimeoutMs = options.bodyTimeoutMs ?? BODY_TIMEOUT_MS
  let ws: WebSocket | null = null
  let peerCaps = new Set<LinkCap>()
  let stopped = false
  let attempt = 0
  let pingTimer: ReturnType<typeof setInterval> | null = null
  let retryTimer: ReturnType<typeof setTimeout> | null = null
  let lastHeard = 0
  const inflight = new Map<string, Inflight>()
  let status: LinkStatus = 'connecting'

  const setStatus = (next: LinkStatus, detail?: string) => {
    status = next
    options.onStatus?.(next, detail)
  }

  function send(frame: TerminalFrame) {
    if (ws?.readyState === WebSocket.OPEN) ws.send(encodeFrame(frame))
  }

  function sendChunk(id: string, bytes: Uint8Array) {
    if (ws?.readyState !== WebSocket.OPEN) return
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
      const slice = bytes.subarray(offset, offset + CHUNK_BYTES)
      if (peerCaps.has('bin')) ws.send(encodeBinaryFrame(BIN_CHUNK, id, slice))
      else send({ t: 'chunk', id, data: Buffer.from(slice).toString('base64') })
    }
  }

  function clearPing() {
    if (pingTimer) clearInterval(pingTimer)
    pingTimer = null
  }

  function stop(item: Inflight) {
    if (item.bodyTimer) clearTimeout(item.bodyTimer)
    item.bodyTimer = null
    item.body = null
    item.abort.abort()
    void item.reader?.cancel().catch(() => {})
  }

  function appendBody(id: string, chunk: Uint8Array) {
    const item = inflight.get(id)
    if (!item?.body) return
    item.bodyBytes += chunk.byteLength
    if (item.bodyBytes > MAX_REQUEST_BODY) {
      inflight.delete(id)
      stop(item)
      send({ t: 'res', id, status: 413, headers: { 'content-type': 'application/json' } })
      sendChunk(id, new TextEncoder().encode(JSON.stringify({ error: 'That request is too large.' })))
      send({ t: 'end', id })
      return
    }
    item.body.push(chunk)
    if (item.head.headers['x-upload-progress-id']) send({ t: 'upload-progress', id, received: item.bodyBytes })
    awaitBody(id, item)
  }

  /** Gives up on a body when nothing more of it comes for a while. A big one on a slow line keeps going. */
  function awaitBody(id: string, item: Inflight) {
    if (item.bodyTimer) clearTimeout(item.bodyTimer)
    item.bodyTimer = setTimeout(() => {
      if (!inflight.delete(id)) return
      stop(item)
      send({ t: 'end', id, error: 'Request body timed out.' })
    }, bodyTimeoutMs)
  }

  function open() {
    if (stopped) return
    setStatus('connecting')
    // Bun's WebSocket takes headers; the token never goes in the URL.
    const socket = new WebSocket(url, { headers: { authorization: `Bearer ${options.token}` } } as unknown as string[])
    socket.binaryType = 'arraybuffer'
    ws = socket
    socket.onopen = () => {
      if (stopped || ws !== socket) {
        socket.close(1000, 'closing stale socket')
        return
      }
      attempt = 0
      peerCaps = new Set()
      lastHeard = Date.now()
      send({
        t: 'hello',
        label: options.label,
        platform: options.platform,
        version: options.version,
        caps: [...LINK_CAPS],
      })
      setStatus('online')
      clearPing()
      pingTimer = setInterval(() => {
        if (Date.now() - lastHeard > pingMs * 2 + 5_000) {
          socket.close()
          return
        }
        send({ t: 'ping' })
      }, pingMs)
    }
    socket.onmessage = (event) => {
      if (ws !== socket) return
      // Anything from the hub shows the link is alive; a pong can sit behind a big body.
      lastHeard = Date.now()
      if (typeof event.data !== 'string') {
        const bin = decodeBinaryFrame(event.data as ArrayBuffer | Uint8Array)
        if (bin?.kind === BIN_BODY) appendBody(bin.id, bin.payload)
        return
      }
      const frame = decodeFrame<HubFrame>(event.data)
      if (frame) onFrame(frame)
    }
    socket.onclose = (event) => {
      if (ws !== socket) return
      clearPing()
      ws = null
      peerCaps = new Set()
      for (const item of inflight.values()) stop(item)
      inflight.clear()
      if (event.code === CLOSE_REMOVED) {
        stopped = true
        setStatus('removed', 'This terminal was removed from the hub. Run join again to add it back.')
        return
      }
      if (stopped) return setStatus('closed')
      const delay = Math.min(maxDelay, minDelay * 2 ** attempt) * (0.75 + Math.random() * 0.5)
      attempt += 1
      setStatus('offline', `Reconnecting in ${Math.round(delay / 1000)}s`)
      retryTimer = setTimeout(open, delay)
    }
    socket.onerror = () => {
      // onclose follows and schedules the retry.
    }
  }

  function onFrame(frame: HubFrame) {
    switch (frame.t) {
      case 'hello':
        peerCaps = new Set(frame.caps ?? [])
        return
      case 'pong':
        return
      case 'req': {
        if (inflight.size >= MAX_INFLIGHT) {
          send({ t: 'res', id: frame.id, status: 503, headers: { 'content-type': 'application/json' } })
          sendChunk(frame.id, new TextEncoder().encode(JSON.stringify({ error: 'Terminal overloaded; retry later.' })))
          send({ t: 'end', id: frame.id })
          return
        }
        const item: Inflight = {
          abort: new AbortController(),
          body: frame.hasBody ? [] : null,
          bodyBytes: 0,
          bodyTimer: null,
          head: frame,
          reader: null,
        }
        inflight.set(frame.id, item)
        if (frame.hasBody) awaitBody(frame.id, item)
        else void dispatch(frame.id, item)
        return
      }
      case 'body':
        appendBody(frame.id, new Uint8Array(Buffer.from(frame.data, 'base64')))
        return
      case 'body-end': {
        const item = inflight.get(frame.id)
        if (!item) return
        if (item.bodyTimer) clearTimeout(item.bodyTimer)
        item.bodyTimer = null
        void dispatch(frame.id, item)
        return
      }
      case 'cancel': {
        const item = inflight.get(frame.id)
        if (!item) return
        inflight.delete(frame.id)
        stop(item)
        return
      }
    }
  }

  async function dispatch(id: string, item: Inflight) {
    const { head } = item
    try {
      const body = item.body ? Buffer.concat(item.body) : undefined
      // Free upload buffers as soon as the Request owns them.
      item.body = null
      const request = new Request(`http://terminal${head.path}`, {
        method: head.method,
        headers: head.headers,
        body,
        signal: item.abort.signal,
      })
      const response = await options.fetch(request)
      if (!inflight.has(id)) {
        void response.body?.cancel().catch(() => {})
        return
      }
      const headers = pickHeaders(response.headers, FORWARDED_RESPONSE_HEADERS)
      const compressible =
        peerCaps.has('gzip') &&
        response.body !== null &&
        !response.headers.has('content-encoding') &&
        isCompressibleContentType(response.headers.get('content-type'))

      if (compressible) {
        const bytes = new Uint8Array(await response.arrayBuffer())
        if (!inflight.has(id)) return
        const gz = bytes.length >= GZIP_MIN_BYTES ? Bun.gzipSync(bytes) : null
        const useGzip = gz !== null && gz.byteLength < bytes.byteLength
        send({ t: 'res', id, status: response.status, headers, ...(useGzip ? { enc: 'gzip' as const } : {}) })
        const payload = useGzip ? gz : bytes
        if (payload.byteLength > 0) sendChunk(id, payload)
      } else {
        send({ t: 'res', id, status: response.status, headers })
        if (response.body) {
          const reader = response.body.getReader()
          item.reader = reader
          for (;;) {
            const { done, value } = (await reader.read()) as { done: boolean; value: Uint8Array }
            if (done || !inflight.has(id)) break
            if (value.byteLength > 0) sendChunk(id, value)
          }
        }
      }
      if (inflight.delete(id)) send({ t: 'end', id })
    } catch (error) {
      if (inflight.delete(id)) send({ t: 'end', id, error: error instanceof Error ? error.message : String(error) })
    }
  }

  open()

  return {
    status: () => status,
    /** A chat spoke up on its own; the hub sends the Web Push. Dropped while offline. */
    notify(message: PushMessage) {
      send({
        t: 'notify',
        kind: message.kind,
        title: message.title,
        body: message.body,
        sessionId: message.sessionId,
        tag: message.tag,
      })
    },
    close() {
      stopped = true
      clearPing()
      if (retryTimer) clearTimeout(retryTimer)
      retryTimer = null
      for (const item of inflight.values()) stop(item)
      inflight.clear()
      ws?.close(1000, 'terminal shutting down')
    },
  }
}

export type HubLink = ReturnType<typeof connectToHub>

function sleep(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve, reject) => {
    if (signal?.aborted) return reject(new Error('aborted'))
    const timer = setTimeout(resolve, ms)
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(timer)
        reject(new Error('aborted'))
      },
      { once: true },
    )
  })
}
