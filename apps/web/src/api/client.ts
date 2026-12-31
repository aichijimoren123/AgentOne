import { localId } from '@/lib/id'

export class ApiError extends Error {
  readonly status: number

  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

/** An admin action the server wants confirmed with a code from its terminal. */
export type AdminChallenge = {
  id: string
  /** What the request will do, as the server describes it. */
  operation: string
  expiresAt: number
}

/**
 * Shows the code dialog. `ask` resolves with the typed code, or `null` if the user cancels;
 * it is called again with an error when the code was wrong. `done` closes the dialog.
 */
export type AdminConfirmer = {
  ask: (challenge: AdminChallenge, error: string | null) => Promise<string | null>
  done: () => void
}

let confirmer: AdminConfirmer | null = null
let unauthorizedHandler: (() => void) | null = null

export function setAdminConfirmer(next: AdminConfirmer | null) {
  confirmer = next
}

export function setUnauthorizedHandler(next: (() => void) | null) {
  unauthorizedHandler = next
}

const CHALLENGE_HEADER = 'x-agent-desk-admin-challenge'
const CODE_HEADER = 'x-agent-desk-admin-code'

/**
 * JSON request against the local server. Throws ApiError with the server's message on failure.
 * Admin actions from another device come back 403 with a challenge; this asks for the terminal
 * code and retries the same request until it goes through or the user cancels.
 */
export async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers)
  if (init?.body && !headers.has('content-type')) headers.set('content-type', 'application/json')

  let asked = false
  try {
    for (;;) {
      const { response, data } = await send(path, { ...init, headers })
      if (response.ok) return data as T

      if (response.status === 401 && !path.startsWith('/auth/')) {
        unauthorizedHandler?.()
      }

      const challenge = response.status === 403 ? readChallenge(data) : null
      if (!challenge || !confirmer) throw new ApiError(messageOf(data, response.status), response.status)

      // The first prompt explains itself; later ones carry the server's reason (wrong or expired code).
      const code = await confirmer.ask(challenge, asked ? messageOf(data, response.status) : null)
      asked = true
      if (code === null) throw new ApiError('Not confirmed. Nothing changed.', 403)
      headers.set(CHALLENGE_HEADER, challenge.id)
      headers.set(CODE_HEADER, code)
    }
  } finally {
    if (asked) confirmer?.done()
  }
}

/** Bodies a terminal reports on, by the id each was sent with. */
const reported = new Map<string, (received: number) => void>()

/** The hub's `upload-progress` event: how many bytes of a body the terminal has. */
export function uploadReceived({ id, received }: { id: string; received: number }) {
  reported.get(id)?.(received)
}

/**
 * Sends one body and reports how much of it has gone out, which `fetch` cannot. Failures read like `request`'s;
 * aborting `signal` rejects with an `AbortError`. `timing` is the response's `Server-Timing`. With `stallMs`, a
 * request that nothing happens on for that long fails as if its connection had dropped.
 *
 * `onProgress` covers the way to the server this page came from. Behind a hub the bytes cross two lines at once,
 * browser to hub and hub to terminal: with `reports`, the terminal says what it has, and each line is half of the
 * progress. Its last report is left out, since only the answer says that the bytes are saved.
 */
export function uploadBody<T>(
  path: string,
  body: Blob,
  options: {
    headers?: Record<string, string>
    signal?: AbortSignal
    onProgress?: (fraction: number) => void
    stallMs?: number
    reports?: boolean
  } = {},
): Promise<{ data: T; timing: string | null }> {
  const { headers = {}, signal, onProgress, stallMs, reports } = options
  const id = reports ? localId('up') : null
  return new Promise((resolve, reject) => {
    const aborted = () => reject(new DOMException('The upload was cancelled.', 'AbortError'))
    if (signal?.aborted) return aborted()
    const xhr = new XMLHttpRequest()
    const abort = () => xhr.abort()
    const dropped = () => reject(new ApiError('The connection dropped during the upload.', 0))
    let stall: ReturnType<typeof setTimeout> | undefined
    const moving = () => {
      if (!stallMs) return
      clearTimeout(stall)
      stall = setTimeout(() => {
        // First, so the abort that follows is not taken for the user's.
        dropped()
        xhr.abort()
      }, stallMs)
    }
    xhr.open('POST', path)
    xhr.withCredentials = true
    for (const [name, value] of Object.entries(headers)) xhr.setRequestHeader(name, value)
    let sent = 0
    let received = 0
    const report = () => {
      moving()
      onProgress?.(id ? (sent + received) / 2 : sent)
    }
    if (id) {
      xhr.setRequestHeader('x-upload-progress-id', id)
      reported.set(id, (bytes) => {
        if (bytes < body.size) received = bytes / body.size
        report()
      })
    }
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) sent = event.loaded / event.total
      report()
    }
    xhr.onload = () => {
      const data = parseJson(xhr.responseText)
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve({ data: data as T, timing: xhr.getResponseHeader('server-timing') })
        return
      }
      if (xhr.status === 401) unauthorizedHandler?.()
      reject(new ApiError(messageOf(data, xhr.status), xhr.status))
    }
    xhr.onerror = dropped
    xhr.onabort = aborted
    xhr.onloadend = () => {
      clearTimeout(stall)
      if (id) reported.delete(id)
      signal?.removeEventListener('abort', abort)
    }
    signal?.addEventListener('abort', abort, { once: true })
    moving()
    xhr.send(body)
  })
}

export function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error && error.message ? error.message : fallback
}

async function send(path: string, init: RequestInit) {
  let response: Response
  try {
    response = await fetch(path, { ...init, credentials: 'include' })
  } catch {
    throw new ApiError('The local server is not responding.', 0)
  }
  return { response, data: parseJson(await response.text()) }
}

function readChallenge(data: unknown): AdminChallenge | null {
  if (!data || typeof data !== 'object' || !('challenge' in data)) return null
  const challenge = (data as { challenge: unknown }).challenge
  if (!challenge || typeof challenge !== 'object') return null
  const { id, operation, expiresAt } = challenge as Record<string, unknown>
  if (typeof id !== 'string' || typeof operation !== 'string' || typeof expiresAt !== 'number') return null
  return { id, operation, expiresAt }
}

function messageOf(data: unknown, status: number) {
  return data && typeof data === 'object' && 'error' in data && typeof data.error === 'string'
    ? data.error
    : `Request failed (${status}).`
}

function parseJson(text: string): unknown {
  if (!text) return null
  try {
    return JSON.parse(text) as unknown
  } catch {
    return null
  }
}
