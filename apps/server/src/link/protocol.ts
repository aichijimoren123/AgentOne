import type { DeviceDTO } from '../types.ts'

/**
 * The hub ↔ terminal link: HTTP requests and responses carried over one WebSocket the terminal
 * opens to the hub. Small control frames are JSON text; body/response chunks use compact binary
 * frames (`[kind:1B][idLen:1B][id][bytes]`) when negotiated, with transparent gzip on compressible
 * buffered responses. Legacy base64 JSON chunks remain accepted for backwards compatibility.
 */

/** Set by the hub on every request it forwards: the paired device that sent it. */
export const DEVICE_HEADER = 'x-agent-desk-device'

/** Close code the hub uses when the terminal was removed; the terminal stops reconnecting. */
export const CLOSE_REMOVED = 4401
/** Close code for a connection replaced by a newer one from the same terminal. */
export const CLOSE_REPLACED = 4409

/** Bytes per body chunk frame. */
export const CHUNK_BYTES = 256 * 1024
/** The same for a request's body: small enough that the progress of a screenshot still moves (`upload-progress`). */
export const BODY_CHUNK_BYTES = 64 * 1024
/** Minimum buffered response size before gzip compression over the link. */
export const GZIP_MIN_BYTES = 1024
/** Maximum concurrent requests in flight per terminal link (overload backpressure). */
export const MAX_INFLIGHT = 256
/**
 * How much of a request body may wait in the hub's socket before it holds back the rest. Bun drops what goes over
 * its own limit (16 MB) without an error, and everything else on the link, pongs included, waits behind it.
 */
export const BODY_WINDOW_BYTES = 1024 * 1024
/** Maximum forwarded request body size. */
export const MAX_REQUEST_BODY = 64 * 1024 * 1024

export const LINK_CAPS = ['bin', 'gzip', 'upload-progress'] as const
export type LinkCap = (typeof LINK_CAPS)[number]

/** Binary frame tags. */
export const BIN_BODY = 1 as const
export const BIN_CHUNK = 2 as const

/** Request headers the hub passes on. Cookies and anything else the browser sent stay at the hub. */
export const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'content-type',
  'last-event-id',
  'x-agent-desk-admin-challenge',
  'x-agent-desk-admin-code',
  'x-agent-desk-signature',
  'x-agent-desk-timestamp',
  'x-hub-signature-256',
  'x-github-event',
  'x-github-delivery',
  'x-file-name',
  'x-upload-progress-id',
  'user-agent',
]

/** Response headers the hub passes back to the browser. */
export const FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'cache-control',
  'content-disposition',
  'etag',
  'last-modified',
  'content-security-policy',
  'x-content-type-options',
]

export type Headers_ = Record<string, string>

export type HubFrame =
  | { t: 'hello'; caps?: LinkCap[] }
  | { t: 'req'; id: string; method: string; path: string; headers: Headers_; hasBody: boolean }
  | { t: 'body'; id: string; data: string }
  | { t: 'body-end'; id: string }
  | { t: 'cancel'; id: string }
  | { t: 'pong' }

export type TerminalFrame =
  | { t: 'hello'; label: string; platform: string; version: string; caps?: LinkCap[] }
  /** How much of a request's body has arrived. Only for a request with an `x-upload-progress-id`. */
  | { t: 'upload-progress'; id: string; received: number }
  | { t: 'res'; id: string; status: number; headers: Headers_; enc?: 'gzip' }
  | { t: 'chunk'; id: string; data: string }
  | { t: 'end'; id: string; error?: string }
  /**
   * A chat spoke up on a terminal; the hub sends the push. `kind` is which sort (a finished turn, an
   * approval, a failure, a wake). An older terminal leaves it out, and the hub treats that as `wake`.
   */
  | { t: 'notify'; kind?: string; title: string; body: string; sessionId?: string; tag?: string }
  | { t: 'ping' }

export function encodeFrame(frame: HubFrame | TerminalFrame) {
  return JSON.stringify(frame)
}

export function decodeFrame<T extends { t: string }>(raw: string | Buffer | ArrayBuffer | Uint8Array): T | null {
  try {
    const text = typeof raw === 'string' ? raw : Buffer.from(raw as Uint8Array).toString('utf8')
    const value = JSON.parse(text) as unknown
    if (!value || typeof value !== 'object' || typeof (value as { t?: unknown }).t !== 'string') return null
    return value as T
  } catch {
    return null
  }
}

/** Packs a data chunk into a single binary WebSocket frame without base64 or JSON overhead. */
export function encodeBinaryFrame(
  kind: typeof BIN_BODY | typeof BIN_CHUNK,
  id: string,
  payload: Uint8Array,
): Uint8Array {
  const idLen = id.length
  const out = Buffer.allocUnsafe(2 + idLen + payload.length)
  out[0] = kind
  out[1] = idLen
  out.write(id, 2, 'ascii')
  out.set(payload, 2 + idLen)
  return out
}

/** Zero-copy view of a binary data frame. */
export function decodeBinaryFrame(
  raw: Uint8Array | ArrayBuffer,
): { kind: typeof BIN_BODY | typeof BIN_CHUNK; id: string; payload: Uint8Array } | null {
  const bytes = raw instanceof Uint8Array ? raw : new Uint8Array(raw)
  if (bytes.length < 2) return null
  const kind = bytes[0]
  if (kind !== BIN_BODY && kind !== BIN_CHUNK) return null
  const idLen = bytes[1]!
  if (bytes.length < 2 + idLen) return null
  const id = Buffer.from(bytes.buffer, bytes.byteOffset + 2, idLen).toString('ascii')
  return { kind, id, payload: bytes.subarray(2 + idLen) }
}

/** True for non-streaming text/JSON responses that shrink dramatically under gzip over WAN links. */
export function isCompressibleContentType(contentType: string | null): boolean {
  if (!contentType) return false
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? ''
  if (!mime || mime === 'text/event-stream') return false
  return (
    mime === 'application/json' ||
    mime.endsWith('+json') ||
    mime.startsWith('text/') ||
    mime === 'application/javascript' ||
    mime === 'application/xml' ||
    mime === 'image/svg+xml'
  )
}

export function pickHeaders(source: Headers, allowed: string[]): Headers_ {
  const out: Headers_ = {}
  for (const name of allowed) {
    const value = source.get(name)
    if (value !== null) out[name] = value
  }
  return out
}

export function encodeDevice(device: DeviceDTO) {
  return Buffer.from(JSON.stringify(device)).toString('base64url')
}

export function readLinkedDevice(header: string | undefined): DeviceDTO | null {
  if (!header) return null
  try {
    const value = JSON.parse(Buffer.from(header, 'base64url').toString('utf8')) as Partial<DeviceDTO>
    if (typeof value.id !== 'string' || typeof value.label !== 'string') return null
    return {
      id: value.id,
      label: value.label,
      pairedAt: typeof value.pairedAt === 'number' ? value.pairedAt : 0,
      lastSeenAt: typeof value.lastSeenAt === 'number' ? value.lastSeenAt : null,
    }
  } catch {
    return null
  }
}
