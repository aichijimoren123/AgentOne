import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { uploadReceived } from '@/api/client'
import { setTerminal } from '@/api/endpoints'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { useComposerDrafts } from '@/state/composer-draft-store'
import type { ImageDraft, Project, ReturnedMessage, Session } from '@/types'
import { Composer } from './Composer'

/**
 * Images in the composer upload as they are picked (docs/plan/file-attachments.md §10): the tile shows how far
 * each one is, sending waits for them and names their ids. The upload is a stubbed `XMLHttpRequest` a test drives.
 */

class FakeXhr {
  static all: FakeXhr[] = []
  upload: { onprogress: ((event: unknown) => void) | null } = { onprogress: null }
  onload: (() => void) | null = null
  onerror: (() => void) | null = null
  onabort: (() => void) | null = null
  onloadend: (() => void) | null = null
  status = 0
  responseText = ''
  withCredentials = false
  aborted = false
  url = ''
  headers: Record<string, string> = {}
  body: Blob | null = null
  open(_method: string, url: string) {
    this.url = url
  }
  setRequestHeader(name: string, value: string) {
    this.headers[name] = value
  }
  getResponseHeader() {
    return null
  }
  send(body: Blob) {
    this.body = body
    FakeXhr.all.push(this)
  }
  abort() {
    this.aborted = true
    this.onabort?.()
    this.onloadend?.()
  }
  progress(fraction: number) {
    this.upload.onprogress?.({ lengthComputable: true, loaded: fraction * 100, total: 100 })
  }
  answer(status: number, body: unknown) {
    this.status = status
    this.responseText = JSON.stringify(body)
    this.onload?.()
    this.onloadend?.()
  }
  /** The host has it, under `id`. */
  done(id: string, extra: object = { images: true }) {
    this.answer(201, { upload: uploaded(id, this), ...extra })
  }
  fail() {
    this.onerror?.()
    this.onloadend?.()
  }
}

function uploaded(id: string, xhr: FakeXhr) {
  const name = decodeURIComponent(xhr.headers['x-file-name']!)
  return { id, name, size: xhr.body!.size, mimeType: xhr.headers['content-type']! }
}

const project = {
  id: 'p1',
  name: 'App',
  slug: 'app',
  workspacePath: '/work/app',
  createdAt: 1,
  branch: 'main',
} as Project
const session = {
  id: 's1',
  projectId: 'p1',
  projectName: 'App',
  projectSlug: 'app',
  workspacePath: '/work/app',
  title: 'Pictures',
  status: 'settled',
  createdAt: 1,
  updatedAt: 2,
  wakeEnabled: true,
  approvalMode: 'ask',
  lastWakeAt: null,
  runKind: null,
} as Session

const real = {
  fetch: globalThis.fetch,
  XMLHttpRequest: globalThis.XMLHttpRequest,
  createImageBitmap: globalThis.createImageBitmap,
}
let discarded: string[]

beforeEach(() => {
  FakeXhr.all = []
  discarded = []
  globalThis.XMLHttpRequest = FakeXhr as unknown as typeof XMLHttpRequest
  globalThis.createImageBitmap = (async () => ({ width: 100, height: 80, close() {} })) as typeof createImageBitmap
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (init?.method === 'DELETE') discarded.push(String(input))
    return Response.json({})
  }) as typeof fetch
})

afterEach(() => {
  cleanup()
  setTerminal(null)
  useComposerDrafts.getState().resetAll()
  Object.assign(globalThis, real)
})

function renderComposer(overrides: Partial<ChatContextValue> = {}) {
  const sendMessage = mock(async (_content: string, _images?: ImageDraft[]) => {})
  const chat = {
    projects: [project],
    newChatProject: project,
    activeSessionId: 's1',
    activeSession: session,
    messages: [],
    isWorking: false,
    pendingToolCall: null,
    models: [{ id: 'm1', name: 'Model One', provider: 'p', images: true }],
    modelsLoaded: true,
    model: 'm1',
    setModel: () => {},
    thinkingLevel: 'off',
    setThinkingLevel: () => {},
    approvalMode: 'ask',
    setApprovalMode: async () => {},
    sendMessage,
    stop: async () => [],
    compact: async () => {},
    startNewChat: () => {},
    ...overrides,
  } as unknown as ChatContextValue
  render(
    <TooltipProvider>
      <ChatContext.Provider value={chat}>
        <Composer />
      </ChatContext.Provider>
    </TooltipProvider>,
  )
  return { sendMessage }
}

async function settle(run: () => void = () => {}) {
  await act(async () => {
    run()
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
}

async function pick(...names: string[]) {
  const input = document.querySelector('input[type="file"][name="images"]') as HTMLInputElement
  const files = names.map((name) => new File([`bytes of ${name}`], name, { type: 'image/png' }))
  await settle(() => fireEvent.change(input, { target: { files } }))
}

const send = () => screen.getByRole('button', { name: 'Send message' }) as HTMLButtonElement
const states = () =>
  [...document.querySelectorAll('[data-state][class*="size-16"]')].map((el) => el.getAttribute('data-state'))

test('picked images upload at once, side by side, and sending waits for them and names their ids', async () => {
  const { sendMessage } = renderComposer()
  await pick('one.png', '二.png')
  expect(FakeXhr.all.map((xhr) => xhr.url)).toEqual(['/api/uploads', '/api/uploads'])
  expect(FakeXhr.all[1]!.headers).toEqual({ 'content-type': 'image/png', 'x-file-name': encodeURIComponent('二.png') })
  // The raw bytes, not base64.
  expect(await FakeXhr.all[0]!.body!.text()).toBe('bytes of one.png')
  expect(states()).toEqual(['uploading', 'uploading'])
  await settle(() => FakeXhr.all[0]!.progress(0.5))
  expect(document.querySelector('[data-progress="0.5"]')).toBeTruthy()

  await settle(() => FakeXhr.all[0]!.done('att_1'))
  expect(states()).toEqual(['done', 'uploading'])
  expect(send().disabled).toBe(true)
  await settle(() => FakeXhr.all[1]!.done('att_2'))
  expect(send().disabled).toBe(false)
  await settle(() => fireEvent.click(send()))
  const images = sendMessage.mock.calls[0]![1]!
  expect(images.map((image) => [image.upload?.id, image.data])).toEqual([
    ['att_1', ''],
    ['att_2', ''],
  ])
  expect(screen.queryByRole('group', { name: 'Attached images' })).toBeNull()
})

const rings = () =>
  [...document.querySelectorAll('[data-progress]')].map((ring) => Number(ring.getAttribute('data-progress')))
/** The hub's event: the terminal has this much of what `xhr` sent. */
const receive = (xhr: FakeXhr, received: number) =>
  uploadReceived({ id: xhr.headers['x-upload-progress-id']!, received })

test('each image fills half its ring to the hub and half on terminal receipts, never finishing before save', async () => {
  setTerminal('host', true)
  renderComposer()
  await pick('a.png', 'b.png')
  const [a, b] = FakeXhr.all as [FakeXhr, FakeXhr]
  expect(a.url).toBe('/api/terminals/host/uploads')
  expect(a.headers['x-upload-progress-id']).toBeTruthy()
  expect(a.headers['x-upload-progress-id']).not.toBe(b.headers['x-upload-progress-id'])
  await settle(() => {
    a.progress(0.5)
    b.progress(1)
  })
  expect(rings()).toEqual([0.25, 0.5])
  await settle(() => receive(b, b.body!.size / 2))
  expect(rings()).toEqual([0.25, 0.75])
  await settle(() => {
    b.progress(1) // The two come over different connections: a late one never turns the ring back.
    receive(b, 1)
    receive(b, b.body!.size) // All there, not saved yet.
    a.progress(1)
  })
  expect(rings()).toEqual([0.5, 0.75])
  await settle(() => a.done('att_a'))
  expect(send().disabled).toBe(true)
  await settle(() => b.done('att_b'))
  expect(send().disabled).toBe(false)
  expect(states()).toEqual(['done', 'done'])
})

test('the way to the hub and the way on to the terminal fill the ring together, half each', async () => {
  setTerminal('host', true)
  renderComposer()
  await pick('a.png')
  const xhr = FakeXhr.all[0]!
  const size = xhr.body!.size
  await settle(() => xhr.progress(0.5))
  expect(rings()).toEqual([0.25])
  await settle(() => receive(xhr, size / 4))
  expect(rings()).toEqual([0.375])
  await settle(() => xhr.progress(1))
  expect(rings()).toEqual([0.625])
  await settle(() => receive(xhr, size * 0.75))
  expect(rings()).toEqual([0.875])
  await settle(() => xhr.done('att_1'))
  expect(states()).toEqual(['done'])
})

test('a retry ignores receipts for the old attempt, and a removed image ignores its own', async () => {
  setTerminal('host', true)
  renderComposer()
  await pick('a.png')
  const old = FakeXhr.all[0]!
  await settle(() => old.fail())
  await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Try uploading a.png again' })))
  const retry = FakeXhr.all[1]!
  await settle(() => receive(old, 7))
  expect(rings()).toEqual([0])
  await settle(() => {
    retry.progress(1)
    receive(retry, 7)
  })
  expect(rings()).toEqual([0.75])
  await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Remove a.png' })))
  expect(retry.aborted).toBe(true)
  await settle(() => receive(retry, 10))
  expect(states()).toEqual([])
})

test('without terminal receipts an older link still shows the full browser upload', async () => {
  setTerminal('host')
  renderComposer()
  await pick('a.png')
  const xhr = FakeXhr.all[0]!
  expect(xhr.headers['x-upload-progress-id']).toBeUndefined()
  await settle(() => xhr.progress(0.8))
  expect(rings()).toEqual([0.8])
  await settle(() => xhr.done('att_1'))
  expect(send().disabled).toBe(false)
})

test('removing an image stops its upload, or discards it once it is there', async () => {
  renderComposer()
  await pick('a.png', 'b.png')
  await settle(() => FakeXhr.all[1]!.done('att_b'))
  await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Remove a.png' })))
  expect(FakeXhr.all[0]!.aborted).toBe(true)
  expect(discarded).toEqual([])
  await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Remove b.png' })))
  expect(discarded).toEqual(['/api/uploads/att_b'])
  expect(states()).toEqual([])
})

test('a failed upload holds the message until it is tried again or removed', async () => {
  const { sendMessage } = renderComposer()
  fireEvent.change(document.querySelector('textarea[name="message"]')!, { target: { value: 'Look' } })
  await pick('a.png')
  await settle(() => FakeXhr.all[0]!.fail())
  expect(states()).toEqual(['error'])
  await settle(() => fireEvent.click(send()))
  expect(sendMessage).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('An image did not upload. Try it again or remove it.')

  await settle(() => fireEvent.click(screen.getByRole('button', { name: 'Try uploading a.png again' })))
  expect(FakeXhr.all).toHaveLength(2)
  expect(states()).toEqual(['uploading'])
  await settle(() => FakeXhr.all[1]!.done('att_1'))
  await settle(() => fireEvent.click(send()))
  expect(sendMessage).toHaveBeenCalledTimes(1)
})

test('a host that does not take images by id still gets them inside the message', async () => {
  const { sendMessage } = renderComposer()
  await pick('a.png', 'b.png')
  // One version takes files only; an older one has no uploads at all.
  await settle(() => FakeXhr.all[0]!.done('att_1', {}))
  await settle(() => FakeXhr.all[1]!.answer(404, { error: 'Not found.' }))
  expect(states()).toEqual(['done', 'done'])
  expect(discarded).toEqual(['/api/uploads/att_1'])
  await settle(() => fireEvent.click(send()))
  expect(sendMessage.mock.calls[0]![1]!.map((image) => [image.upload, atob(image.data)])).toEqual([
    [null, 'bytes of a.png'],
    [null, 'bytes of b.png'],
  ])
})

test('an image whose chat is deleted while it uploads is discarded when it lands', async () => {
  renderComposer()
  await pick('a.png')
  await settle(() => useComposerDrafts.getState().removeDraft('local:s1'))
  await settle(() => FakeXhr.all[0]!.done('att_1'))
  expect(discarded).toEqual(['/api/uploads/att_1'])
  expect(states()).toEqual([])
})

test('images of a message a stop hands back return as drafts, ready to send', async () => {
  const picture = { id: 'att_9', name: 'shot.png', size: 5, mimeType: 'image/png' }
  const { sendMessage } = renderComposer({
    isWorking: true,
    stop: async (): Promise<ReturnedMessage[]> => [{ text: 'look', images: 0, pictures: [picture] }],
  })
  await settle(() => fireEvent.click(screen.getByRole('button', { name: /stop/i })))
  expect(states()).toEqual(['done'])
  expect(document.body.textContent).not.toContain('not sent')
  await settle(() => fireEvent.click(send()))
  expect(sendMessage.mock.calls[0]![1]!.map((image) => image.upload)).toEqual([picture])
})
