import type { DeviceDTO } from '../types.ts'

/**
 * The hub ↔ terminal link: HTTP requests and responses carried over one WebSocket the terminal
 * opens to the hub. Every frame is one JSON text message; bodies are base64 in chunks, so a long
 * SSE stream or a large upload never needs one big frame. See docs/plan/hub-and-terminals.md.
 */

/** Set by the hub on every request it forwards: the paired device that sent it. */
export const DEVICE_HEADER = 'x-agent-desk-device'

/** Close code the hub uses when the terminal was removed; the terminal stops reconnecting. */
export const CLOSE_REMOVED = 4401
/** Close code for a connection replaced by a newer one from the same terminal. */
export const CLOSE_REPLACED = 4409

/** Bytes per body chunk frame (before base64). */
export const CHUNK_BYTES = 256 * 1024

/** Request headers the hub passes on. Cookies and anything else the browser sent stay at the hub. */
export const FORWARDED_REQUEST_HEADERS = [
  'accept',
  'content-type',
  'last-event-id',
  'x-agent-desk-admin-challenge',
  'x-agent-desk-admin-code',
  // Webhook deliveries are verified by the terminal that owns the webhook.
  'x-agent-desk-signature',
  'x-agent-desk-timestamp',
  'x-hub-signature-256',
  'x-github-event',
  'x-github-delivery',
  'user-agent',
]

/** Response headers the hub passes back to the browser. */
export const FORWARDED_RESPONSE_HEADERS = [
  'content-type',
  'cache-control',
  'content-disposition',
  'etag',
  'last-modified',
]

export type Headers_ = Record<string, string>

export type HubFrame =
  | { t: 'req'; id: string; method: string; path: string; headers: Headers_; hasBody: boolean }
  | { t: 'body'; id: string; data: string }
  | { t: 'body-end'; id: string }
  | { t: 'cancel'; id: string }
  | { t: 'pong' }

export type TerminalFrame =
  | { t: 'hello'; label: string; platform: string; version: string }
  | { t: 'res'; id: string; status: number; headers: Headers_ }
  | { t: 'chunk'; id: string; data: string }
  | { t: 'end'; id: string; error?: string }
  | { t: 'notify'; title: string; body: string; sessionId?: string; tag?: string }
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

/** Splits bytes into base64 chunks of at most CHUNK_BYTES each. */
export function* base64Chunks(bytes: Uint8Array) {
  for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
    yield Buffer.from(bytes.subarray(offset, offset + CHUNK_BYTES)).toString('base64')
  }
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
