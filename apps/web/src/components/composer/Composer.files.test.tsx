import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { useComposerDrafts } from '@/state/composer-draft-store'
import type { Project, Session } from '@/types'
import { Composer } from './Composer'

/**
 * Attaching files in the desktop composer (docs/plan/file-attachments.md §6): any file uploads as it is picked,
 * shows as a card, and goes with the message as an upload id. The server is a stubbed `fetch`.
 */

const project: Project = {
  id: 'p1',
  name: 'App',
  slug: 'app',
  workspacePath: '/work/app',
  createdAt: 1,
  branch: 'main',
}
const session = {
  id: 's1',
  projectId: 'p1',
  projectName: 'App',
  projectSlug: 'app',
  workspacePath: '/work/app',
  title: 'Docs',
  status: 'settled',
  createdAt: 1,
  updatedAt: 2,
  wakeEnabled: true,
  approvalMode: 'ask',
  lastWakeAt: null,
  runKind: null,
} as Session

const realFetch = globalThis.fetch
let calls: { method: string; url: string; headers: Headers; body: unknown }[]
let failUploads = false

beforeEach(() => {
  calls = []
  failUploads = false
  let next = 0
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? 'GET'
    const headers = new Headers(init?.headers)
    calls.push({ method, url, headers, body: init?.body })
    if (url === '/api/uploads' && method === 'POST') {
      if (failUploads) return Response.json({ error: 'Each file must be under 50 MB.' }, { status: 413 })
      const body = init?.body as Blob
      next += 1
      return Response.json(
        {
          upload: {
            id: `att_${next}`,
            name: decodeURIComponent(headers.get('x-file-name') ?? ''),
            size: body.size,
            mimeType: headers.get('content-type'),
          },
        },
        { status: 201 },
      )
    }
    if (url.startsWith('/api/uploads/') && method === 'DELETE') return Response.json({ ok: true })
    return Response.json({})
  }) as typeof fetch
})

afterEach(() => {
  cleanup()
  useComposerDrafts.getState().resetAll()
  globalThis.fetch = realFetch
})

function renderComposer(overrides: Partial<ChatContextValue> = {}) {
  const sendMessage = mock(async () => {})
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

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
}

function pick(name: 'files' | 'images', files: File[]) {
  const input = document.querySelector(`input[type="file"][name="${name}"]`) as HTMLInputElement
  fireEvent.change(input, { target: { files } })
}

function message() {
  return document.querySelector('textarea[name="message"]') as HTMLTextAreaElement
}

test('a picked file uploads, shows as a card, and goes with the message', async () => {
  const { sendMessage } = renderComposer()
  const input = document.querySelector('input[type="file"][name="files"]') as HTMLInputElement
  // Any file: no `accept` filter on this picker.
  expect(input.getAttribute('accept')).toBeNull()

  pick('files', [new File(['%PDF-1.7'], '报告.pdf', { type: 'application/pdf' })])
  expect(screen.getByRole('status').textContent).toBe('Uploading…')
  await settle()
  const upload = calls.find((call) => call.url === '/api/uploads')!
  expect(upload.headers.get('x-file-name')).toBe(encodeURIComponent('报告.pdf'))
  expect(upload.headers.get('content-type')).toBe('application/pdf')
  const cards = screen.getByRole('group', { name: 'Attached files' })
  expect(cards.textContent).toContain('报告.pdf')
  expect(cards.textContent).toContain('8 B')

  fireEvent.change(message(), { target: { value: 'Summarize this' } })
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  await settle()
  expect(sendMessage).toHaveBeenCalledWith('Summarize this', [], undefined, [
    { id: 'att_1', name: '报告.pdf', size: 8, mimeType: 'application/pdf' },
  ])
  expect(screen.queryByRole('group', { name: 'Attached files' })).toBeNull()
})

test('a file alone can be sent, and nothing sends while it is still uploading', async () => {
  const { sendMessage } = renderComposer()
  const send = () => screen.getByRole('button', { name: 'Send message' }) as HTMLButtonElement
  expect(send().disabled).toBe(true)
  pick('files', [new File(['<p>hi</p>'], 'page.html', { type: 'text/html' })])
  // Still uploading.
  expect(send().disabled).toBe(true)
  await settle()
  expect(send().disabled).toBe(false)
  fireEvent.click(send())
  await settle()
  expect(sendMessage).toHaveBeenCalledTimes(1)
  expect((sendMessage.mock.calls[0] as unknown[])[0]).toBe('')
})

test('dropping and pasting route pictures as images and everything else as files', async () => {
  renderComposer()
  const frame = document.querySelector('[data-slot="composer-frame"]') as HTMLElement
  const doc = new File(['docx'], 'notes.docx', { type: 'application/octet-stream' })
  const shot = new File([new Uint8Array([137, 80, 78, 71])], 'shot.png', { type: 'image/png' })
  fireEvent.drop(frame, { dataTransfer: { files: [doc, shot], types: ['Files'] } })
  await settle()
  expect(screen.getByRole('group', { name: 'Attached files' }).textContent).toContain('notes.docx')
  expect(screen.getByRole('group', { name: 'Attached images' })).toBeTruthy()

  fireEvent.paste(message(), { clipboardData: { files: [new File(['x'], 'data.csv', { type: 'text/csv' })] } })
  await settle()
  expect(screen.getByRole('group', { name: 'Attached files' }).textContent).toContain('data.csv')
})

test('a model that reads no images still takes a picture, as a file', async () => {
  renderComposer({
    models: [{ id: 'm1', name: 'Model One', provider: 'p', images: false }],
  } as Partial<ChatContextValue>)
  pick('files', [new File([new Uint8Array([1, 2, 3])], 'shot.png', { type: 'image/png' })])
  await settle()
  expect(screen.queryByRole('group', { name: 'Attached images' })).toBeNull()
  expect(screen.getByRole('group', { name: 'Attached files' }).textContent).toContain('shot.png')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('removing a card discards its upload; a failed upload says why', async () => {
  renderComposer()
  pick('files', [new File(['a'], 'a.txt', { type: 'text/plain' })])
  await settle()
  fireEvent.click(screen.getByRole('button', { name: 'Remove a.txt' }))
  await settle()
  expect(calls.some((call) => call.method === 'DELETE' && call.url === '/api/uploads/att_1')).toBe(true)
  expect(screen.queryByRole('group', { name: 'Attached files' })).toBeNull()

  failUploads = true
  pick('files', [new File(['b'], 'b.zip', { type: 'application/zip' })])
  await settle()
  expect(screen.getByRole('group', { name: 'Attached files' }).textContent).toContain('Each file must be under 50 MB.')
  expect((screen.getByRole('button', { name: 'Send message' }) as HTMLButtonElement).disabled).toBe(true)
})

test('too many or too big files are stopped before they upload', async () => {
  renderComposer()
  const big = new File(['x'], 'huge.bin')
  Object.defineProperty(big, 'size', { value: 50 * 1024 * 1024 + 1 })
  pick('files', [big])
  await settle()
  expect(calls.filter((call) => call.url === '/api/uploads')).toHaveLength(0)
  expect(screen.getByRole('group', { name: 'Attached files' }).textContent).toContain('Each file must be under 50 MB.')

  const many = Array.from({ length: 9 }, (_, i) => new File(['x'], `${i}.txt`, { type: 'text/plain' }))
  pick('files', many)
  await settle()
  // One card is already there: seven more fit.
  expect(calls.filter((call) => call.url === '/api/uploads')).toHaveLength(7)
  expect(document.body.textContent).toContain('Attach at most 8 files.')
})

test('a file that did not upload holds the message until it is tried again', async () => {
  const { sendMessage } = renderComposer()
  fireEvent.change(message(), { target: { value: 'Look' } })
  failUploads = true
  pick('files', [new File(['v'], 'v.mp4', { type: 'video/mp4' })])
  await settle()
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  await settle()
  expect(sendMessage).not.toHaveBeenCalled()
  expect(document.body.textContent).toContain('A file did not upload. Try it again or remove it.')

  failUploads = false
  fireEvent.click(screen.getByRole('button', { name: 'Try uploading v.mp4 again' }))
  await settle()
  fireEvent.click(screen.getByRole('button', { name: 'Send message' }))
  await settle()
  expect((sendMessage.mock.calls[0] as unknown[])[3]).toEqual([
    { id: 'att_1', name: 'v.mp4', size: 1, mimeType: 'video/mp4' },
  ])
})
