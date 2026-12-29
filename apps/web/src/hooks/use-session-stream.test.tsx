import { afterEach, expect, test } from 'bun:test'
import { cleanup, render, waitFor } from '@testing-library/react'
import { ToolTrace } from '@/components/chat/ToolTrace'
import type { Message } from '@/types'
import { useSessionStream } from './use-session-stream'

const realFetch = globalThis.fetch
const realEventSource = globalThis.EventSource

afterEach(() => {
  cleanup()
  globalThis.fetch = realFetch
  globalThis.EventSource = realEventSource
})

const nothing = () => {}

function Probe({ onPage }: { onPage: (messages: Message[]) => void }) {
  useSessionStream('s1', {
    onSnapshot: (_id, _session, messages) => onPage(messages),
    onMessage: nothing,
    onRemoved: nothing,
    onToken: nothing,
    onProjection: nothing,
    onSession: nothing,
  })
  return null
}

test('a chat opens with what each tool call was about, not only its name', async () => {
  const asked: URL[] = []
  globalThis.EventSource = class extends EventTarget {
    close() {}
  } as unknown as typeof EventSource
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    asked.push(new URL(String(input), 'http://desk.test'))
    const tool = { id: 't1', sessionId: 's1', role: 'tool', content: '', attachments: [], toolName: 'bash' }
    const row = {
      ...tool,
      toolInput: { command: '\ngit status' },
      toolStatus: 'done',
      status: 'complete',
      createdAt: 1,
    }
    const page = { view: 'summary', limit: 40, nextCursor: null, prevCursor: null }
    return Response.json({ session: { id: 's1' }, messages: [row], page })
  }) as typeof fetch

  let messages: Message[] = []
  render(<Probe onPage={(page) => (messages = page)} />)
  await waitFor(() => expect(messages).toHaveLength(1))
  expect(asked[0]!.searchParams.get('view')).toBe('summary')
  expect(asked[0]!.searchParams.get('toolView')).toBeNull()

  const { container } = render(<ToolTrace tools={messages} onDecide={async () => {}} />)
  expect(container.textContent).toContain('Ran git status')
})
