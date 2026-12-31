import type { Upload } from '@/types'
import { ApiError, request, uploadBody } from './client'

/**
 * Files over one part go up in parts (docs/plan/file-attachments.md §11). A phone changes networks, or puts the app
 * in the background, and the request it had open is gone: this then costs one part, sent again on its own, where it
 * used to cost the whole video.
 */
export const PART_BYTES = 2 * 1024 * 1024
/** Parts halve each time one fails, down to this: on a bad line a short request has the better chance. They grow back. */
const MIN_PART_BYTES = 256 * 1024
/** Tries in a row that get nothing across before the upload gives up, about a minute with the waits between them. */
const MAX_FAILURES = 8
const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 15_000
/** A part that moves nothing for this long is stuck on a dead connection. */
const STALL_MS = 45_000

/** Short: a file card has room for about 20 letters. */
export const CUT_OFF = 'Cut off. Try again.'

type PartStatus = { id: string; received: number; upload: Upload | null }

export type UploadOptions = {
  signal?: AbortSignal
  onProgress?: (fraction: number) => void
  /** True while the connection is down and the upload waits to go on, false once it does. */
  onWaiting?: (waiting: boolean) => void
  /** The host is behind a hub and says how much it has (`uploadBody`). */
  reports?: boolean
}

/** Uploads that gave up, by file, so trying again goes on from what the host already has. */
const started = new WeakMap<Blob, { base: string; id: string }>()

/** Tests: the wait after a first failure. */
let firstWait = FIRST_WAIT_MS
export function setFirstWait(ms: number = FIRST_WAIT_MS) {
  firstWait = ms
}

/**
 * Uploads `file` to `base` (`/api/uploads` of one host, fixed for the whole upload: the user may switch hosts
 * meanwhile). Null when the host runs a version that takes no parts.
 */
export async function uploadInParts(
  base: string,
  file: Blob,
  name: string,
  options: UploadOptions = {},
): Promise<Upload | null> {
  const { signal, onProgress, reports } = options
  const known = started.get(file)
  let id = known?.base === base ? known.id : null
  let status: PartStatus | null = null
  let size = PART_BYTES

  const forget = () => {
    started.delete(file)
    if (id) void request(`${base}/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {})
  }

  try {
    if (id) {
      try {
        status = await persist(() => request<PartStatus>(`${base}/parts/${id}`, { signal }), options)
      } catch (error) {
        // The host cleared it away since: start over.
        if (!(error instanceof ApiError) || error.status !== 404) throw error
        id = null
      }
    }
    if (!status) {
      try {
        const body = JSON.stringify({ name, mimeType: file.type, size: file.size })
        status = await persist(() => request<PartStatus>(`${base}/parts`, { method: 'POST', body, signal }), options)
      } catch (error) {
        if (error instanceof ApiError && error.status === 404) return null
        throw error
      }
      id = status.id
      started.set(file, { base, id })
    }

    const path = `${base}/parts/${encodeURIComponent(status.id)}`
    let current: PartStatus = status
    while (!current.upload) {
      const offset = current.received
      onProgress?.(offset / file.size)
      const part = await readBytes(file, offset, Math.min(file.size, offset + size))
      let failed = false
      current = await persist(async () => {
        // After a failure the host may have the part all the same, only its answer was lost: ask before sending.
        if (failed) {
          const now = await request<PartStatus>(path, { signal })
          if (now.upload || now.received !== offset) return now
        }
        try {
          const sent = await uploadBody<PartStatus>(
            `${path}?offset=${offset}`,
            // A retry sends less of the same part.
            part.slice(0, size),
            {
              signal,
              stallMs: STALL_MS,
              reports,
              headers: { 'content-type': 'application/octet-stream' },
              onProgress: (fraction) => onProgress?.((offset + fraction * Math.min(size, part.size)) / file.size),
            },
          )
          return sent.data
        } catch (error) {
          failed = true
          size = Math.max(MIN_PART_BYTES, Math.floor(size / 2))
          throw error
        }
      }, options)
      if (!failed) size = Math.min(PART_BYTES, size * 2)
    }
    started.delete(file)
    onProgress?.(1)
    return current.upload
  } catch (error) {
    if (signal?.aborted) {
      forget()
      throw cancelled()
    }
    throw error
  }
}

/**
 * Runs `send` until it goes through. A connection that dropped, or a host that is away for a moment, is tried again
 * after a wait; anything else the server said, and a cancel, comes straight back.
 */
export async function persist<T>(send: () => Promise<T>, { signal, onWaiting }: UploadOptions = {}): Promise<T> {
  for (let failures = 0; ;) {
    if (signal?.aborted) throw cancelled()
    try {
      const result = await send()
      if (failures > 0) onWaiting?.(false)
      return result
    } catch (error) {
      if (signal?.aborted) throw cancelled()
      if (!(error instanceof ApiError) || !isPassing(error.status)) throw error
      failures += 1
      if (failures >= MAX_FAILURES) throw error.status === 0 ? new ApiError(CUT_OFF, 0) : error
      onWaiting?.(true)
      await pause(Math.min(LONGEST_WAIT_MS, firstWait * 2 ** (failures - 1)), signal)
    }
  }
}

/**
 * A copy of part of the file in memory. A phone may take a picked file away again (iOS clears its copy of a video),
 * and a request that reads from it then fails just like a dropped connection. Reading first tells the two apart.
 */
export async function readBytes(file: Blob, from = 0, to = file.size): Promise<Blob> {
  try {
    return new Blob([await file.slice(from, to).arrayBuffer()], { type: file.type })
  } catch {
    throw new Error('This file can no longer be read. Remove it and pick it again.')
  }
}

/** The connection, the hub, Cloudflare in front of it, or a host that is reconnecting: worth another try. */
function isPassing(status: number) {
  return status === 0 || status === 408 || status === 429 || (status >= 502 && status <= 504) || status >= 520
}

function cancelled() {
  return new DOMException('The upload was cancelled.', 'AbortError')
}

/** Waits, but not past the moment the network or the app comes back, or the upload is cancelled. */
function pause(ms: number, signal?: AbortSignal) {
  return new Promise<void>((resolve) => {
    const visible = () => {
      if (document.visibilityState === 'visible') done()
    }
    const done = () => {
      clearTimeout(timer)
      window.removeEventListener('online', done)
      document.removeEventListener('visibilitychange', visible)
      signal?.removeEventListener('abort', done)
      resolve()
    }
    const timer = setTimeout(done, ms)
    window.addEventListener('online', done)
    document.addEventListener('visibilitychange', visible)
    signal?.addEventListener('abort', done)
  })
}
