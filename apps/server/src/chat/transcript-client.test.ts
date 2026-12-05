import { expect, test } from 'bun:test'
import { mergeSnapshot, prependMessages, upsertMessage } from '../../../web/src/lib/transcript.ts'
import type { Message } from '../../../web/src/types.ts'

function message(id: string, content: string, group: number, extra: Partial<Message> = {}): Message {
  return {
    id,
    sessionId: 'sess',
    role: 'assistant',
    content,
    attachments: [],
    toolName: null,
    toolInput: null,
    toolStatus: null,
    status: 'complete',
    createdAt: group,
    order: { group, position: 0 },
    ...extra,
  }
}

test('a recent page keeps older messages and a body that was already expanded', () => {
  const older = message('a', 'older', 1)
  const expanded = message('b', 'full body', 2, { body: 'full', truncated: false })
  const summary = message('b', 'full', 2, { body: 'summary', truncated: true })
  const tail = message('c', 'tail', 3, { body: 'summary' })
  const merged = mergeSnapshot([older, expanded], [summary, tail], { nextCursor: 'b' })
  expect(merged.map((item) => item.id)).toEqual(['a', 'b', 'c'])
  expect(merged[1]?.content).toBe('full body')
  expect(merged[1]?.body).toBe('full')
})

test('a page that reaches the start of the transcript replaces what is on screen', () => {
  const stale = message('gone', 'stale', 1)
  const fresh = message('now', 'fresh', 2)
  expect(mergeSnapshot([stale], [fresh], { nextCursor: null })).toEqual([fresh])
  expect(mergeSnapshot([stale], [fresh])).toEqual([fresh])
})

test('older pages are prepended once', () => {
  const current = [message('c', 'c', 3), message('d', 'd', 4)]
  const older = [message('a', 'a', 1), message('b', 'b', 2), message('c', 'c', 3)]
  expect(prependMessages(current, older).map((item) => item.id)).toEqual(['a', 'b', 'c', 'd'])
})

test('a live full message replaces a summary', () => {
  const summary = message('b', 'short', 2, { body: 'summary', truncated: true })
  const full = message('b', 'short and the rest', 2)
  expect(upsertMessage([summary], full)[0]?.content).toBe('short and the rest')
})
