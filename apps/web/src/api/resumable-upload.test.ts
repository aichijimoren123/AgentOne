import { afterEach, beforeEach, expect, test } from 'bun:test'
import { uploadReceived } from './client'
import * as api from './endpoints'
import { CUT_OFF, PART_BYTES, setFirstWait } from './resumable-upload'

/**
 * Uploading over a line that drops (docs/plan/file-attachments.md §11). The host is a stub that keeps the bytes it
 * gets; `line` decides what becomes of each part.
 */

type Fate = 'ok' | 'drop' | 'answer lost' | 'host away' | 'refused'

const real = { fetch: globalThis.fetch, XMLHttpRequest: globalThis.XMLHttpRequest }
let host: { takesParts: boolean; bytes: Uint8Array; size: number; type: string }
let line: Fate[]
/** `POST`s of bytes, as `offset+length`. */
let sent: string[]
let requests: string[]

function status() {
  const received = host.bytes.length
  const upload = received === host.size ? { id: 'att_1', name: 'v.mp4', size: received, mimeType: host.type } : null
  return { id: 'att_1', received, upload }
}

class Xhr {
  upload: { onprogress: ((event: unknown) => void) | null } = { onprogress: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  onloadend: (() => void) | null = null
  status = 0
  responseText = ''
  withCredentials = false
  url = ''
  gone = false
  open(_method: string, url: string) {
    this.url = url
  }
  headers: Record<string, string> = {}
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }
  getResponseHeader() {
    return null
  }
  abort() {
    this.gone = true
    this.onabort?.()
    this.onloadend?.()
  }
  send(body: Blob) {
    const offset = Number(new URL(this.url, 'http://x').searchParams.get('offset'))
    sent.push(`${offset}+${body.size}`)
    void body.arrayBuffer().then((buffer) => {
      if (this.gone) return
      const fate = line.shift() ?? 'ok'
      this.upload.onprogress?.({ lengthComputable: true, loaded: body.size / 2, total: body.size })
      // What a terminal behind a hub says, when it is asked to: it has half of that, then all of the part.
      const id = this.headers['x-upload-progress-id']
      if (id) for (const received of [body.size / 4, body.size]) uploadReceived({ id, received })
      if (fate === 'ok' || fate === 'answer lost') {
        if (offset === host.bytes.length) host.bytes = Buffer.concat([host.bytes, new Uint8Array(buffer)])
      }
      if (fate === 'drop' || fate === 'answer lost') this.onerror?.()
      else {
        this.status = fate === 'ok' ? 200 : fate === 'host away' ? 503 : 400
        this.responseText = JSON.stringify(fate === 'ok' ? status() : { error: `It was ${fate}.` })
        this.onload?.()
      }
      this.onloadend?.()
    })
  }
}

beforeEach(() => {
  host = { takesParts: true, bytes: new Uint8Array(), size: 0, type: '' }
  line = []
  sent = []
  requests = []
  setFirstWait(1)
  globalThis.XMLHttpRequest = Xhr as unknown as typeof XMLHttpRequest
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input).replace('/api/terminals/host/', '/api/')
    const method = init?.method ?? 'GET'
    requests.push(`${method} ${url}`)
    if (url === '/api/uploads/parts') {
      if (!host.takesParts) return Response.json({ error: 'Not found.' }, { status: 404 })
      const { size, mimeType } = JSON.parse(String(init?.body))
      Object.assign(host, { bytes: new Uint8Array(), size, type: mimeType })
      return Response.json(status(), { status: 201 })
    }
    if (url === '/api/uploads') {
      const body = init?.body as Blob
      if (line.shift() === 'drop') throw new TypeError('Load failed')
      return Response.json({ upload: { id: 'att_whole', name: 'v.mp4', size: body.size, mimeType: body.type } })
    }
    return Response.json(status())
  }) as typeof fetch
})

afterEach(() => {
  setFirstWait()
  Object.assign(globalThis, real)
})

function video(size: number) {
  const bytes = new Uint8Array(size).map((_, i) => (i * 31) % 251)
  return { bytes, file: new File([bytes], 'v.mp4', { type: 'video/mp4' }) }
}

test('a big file goes in parts and says how far it is', async () => {
  const { bytes, file } = video(PART_BYTES * 2 + 10)
  const progress: number[] = []
  const upload = await api.uploadFile(file, 'v.mp4', { onProgress: (fraction) => progress.push(fraction) })
  expect(upload).toEqual({ id: 'att_1', name: 'v.mp4', size: bytes.length, mimeType: 'video/mp4' })
  expect(sent).toEqual([`0+${PART_BYTES}`, `${PART_BYTES}+${PART_BYTES}`, `${PART_BYTES * 2}+10`])
  expect(Buffer.from(host.bytes).equals(Buffer.from(bytes))).toBe(true)
  expect(progress).toEqual([...progress].sort((a, b) => a - b))
  expect(progress.at(-1)).toBe(1)
})

test('a dropped connection, a lost answer and a host that is away cost one part each, and the file is whole', async () => {
  const { bytes, file } = video(PART_BYTES * 4)
  line = ['ok', 'drop', 'ok', 'answer lost', 'host away', 'drop']
  const waiting: boolean[] = []
  const upload = await api.uploadFile(file, 'v.mp4', { onWaiting: (value) => waiting.push(value) })
  expect(upload.size).toBe(bytes.length)
  expect(Buffer.from(host.bytes).equals(Buffer.from(bytes))).toBe(true)
  // Tried again with less.
  expect(sent.slice(0, 3)).toEqual([
    `0+${PART_BYTES}`,
    `${PART_BYTES}+${PART_BYTES}`,
    `${PART_BYTES}+${PART_BYTES / 2}`,
  ])
  expect(waiting[0]).toBe(true)
  expect(waiting.at(-1)).toBe(false)
})

test('an upload that gives up goes on from there when tried again', async () => {
  const { bytes, file } = video(PART_BYTES * 2)
  line = ['ok', ...Array<Fate>(8).fill('drop')]
  await expect(api.uploadFile(file, 'v.mp4')).rejects.toThrow(CUT_OFF)
  sent = []
  requests = []
  await api.uploadFile(file, 'v.mp4')
  expect(requests).toEqual(['GET /api/uploads/parts/att_1'])
  expect(sent).toEqual([`${PART_BYTES}+${PART_BYTES}`])
  expect(Buffer.from(host.bytes).equals(Buffer.from(bytes))).toBe(true)
})

test('what the server refuses is not tried again', async () => {
  line = ['refused']
  await expect(api.uploadFile(video(PART_BYTES + 1).file, 'v.mp4')).rejects.toThrow('It was refused.')
  expect(sent).toHaveLength(1)
})

test('cancelling stops the upload, also while it waits, and clears what the host has', async () => {
  setFirstWait(60_000)
  line = ['drop']
  const controller = new AbortController()
  const uploading = api.uploadFile(video(PART_BYTES + 1).file, 'v.mp4', {
    signal: controller.signal,
    onWaiting: () => setTimeout(() => controller.abort(), 5),
  })
  await expect(uploading).rejects.toThrow('The upload was cancelled.')
  expect(sent).toHaveLength(1)
  expect(requests.at(-1)).toBe('DELETE /api/uploads/att_1')
})

test('a small file, and a big one for a host that takes no parts, go whole and are tried again too', async () => {
  line = ['drop']
  expect((await api.uploadFile(video(10).file, 'v.mp4')).id).toBe('att_whole')
  expect(requests).toEqual(['POST /api/uploads', 'POST /api/uploads'])
  requests = []
  host.takesParts = false
  expect(await api.uploadFile(video(PART_BYTES + 1).file, 'v.mp4')).toMatchObject({ size: PART_BYTES + 1 })
  expect(requests).toEqual(['POST /api/uploads/parts', 'POST /api/uploads'])
})

test('a file the phone took away again says so, not that the connection dropped', async () => {
  const { file } = video(PART_BYTES + 1)
  file.slice = () => {
    throw new DOMException('gone', 'NotReadableError')
  }
  await expect(api.uploadFile(file, 'v.mp4')).rejects.toThrow('can no longer be read')
})

test('behind a hub a part counts by what has gone out and what the terminal has, half each', async () => {
  api.setTerminal('host', true)
  try {
    const file = new Blob([new Uint8Array(PART_BYTES * 2)], { type: 'video/mp4' })
    const seen: number[] = []
    await api.uploadFile(file, 'v.mp4', { onProgress: (fraction) => seen.push(fraction) })
    // Per part: half out, then a quarter there too. All of it there is not saved yet, so that adds nothing.
    expect(seen).toEqual([0, 0.125, 0.1875, 0.1875, 0.5, 0.625, 0.6875, 0.6875, 1])
  } finally {
    api.setTerminal(null)
  }
})
