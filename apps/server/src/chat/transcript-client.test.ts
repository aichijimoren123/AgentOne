import { expect, test } from 'bun:test'
import {
  mergeRestAndLive,
  mergeSnapshot,
  prependMessages,
  reconcileSnapshot,
  transcriptGap,
  upsertMessage,
} from '../../../web/src/lib/transcript.ts'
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

test('reconnect snapshot preserves an already-paged older cursor instead of resetting it to the tail page', () => {
  const loaded = [message('a', 'a', 1), message('b', 'b', 2), message('c', 'c', 3)]
  const tail = [message('b', 'b', 2, { body: 'summary' }), message('c', 'c', 3, { body: 'summary' })]
  // User already loaded back to the very start (`nextCursor: null`).
  const reachedStart = reconcileSnapshot(loaded, null, tail, { nextCursor: 'b' })
  expect(reachedStart.messages.map((m) => m.id)).toEqual(['a', 'b', 'c'])
  expect(reachedStart.nextCursor).toBeNull()

  // User paged to `a` (`nextCursor: 'a'`); reconnect must keep `'a'`, not overwrite with `'b'`.
  const midHistory = reconcileSnapshot(loaded, 'a', tail, { nextCursor: 'b' })
  expect(midHistory.messages.map((m) => m.id)).toEqual(['a', 'b', 'c'])
  expect(midHistory.nextCursor).toBe('a')
})

test('reconnect drops disconnected old prefix when a gap formed offline instead of stitching a silent hole', () => {
  const oldPage = [message('a', 'a', 1), message('b', 'b', 2)]
  const freshTail = [message('y', 'y', 50, { body: 'summary' }), message('z', 'z', 51, { body: 'summary' })]
  const reconciled = reconcileSnapshot(oldPage, 'a', freshTail, { nextCursor: 'y' })
  expect(reconciled.messages.map((m) => m.id)).toEqual(['y', 'z'])
  expect(reconciled.nextCursor).toBe('y')
})

test('a streaming partial row never blocks a completed truncated summary on reconnect, and diverged prefixes refresh', () => {
  const streamingPartial = message('t1', 'X'.repeat(300), 2, { role: 'tool', status: 'streaming' })
  const completedSummary = message('t1', 'X'.repeat(240), 2, {
    role: 'tool',
    status: 'complete',
    body: 'summary',
    truncated: true,
  })
  const merged = upsertMessage([streamingPartial], completedSummary)[0]!
  expect(merged.status).toBe('complete')
  expect(merged.body).toBe('summary')
  expect(merged.truncated).toBe(true)

  const staleExpanded = message('a1', 'old full content', 3, { body: 'full', truncated: false })
  const rewrittenSummary = message('a1', 'new content', 3, { body: 'summary', truncated: true })
  const refreshed = upsertMessage([staleExpanded], rewrittenSummary)[0]!
  expect(refreshed.content).toBe('new content')
  expect(refreshed.truncated).toBe(true)
})

test('a live event buffered during the REST page is merged, and a missing head asks for the gap', () => {
  const page = [message('a', 'page', 1, { body: 'summary' })]
  const late = message('b', 'arrived while loading', 2)
  const caught = mergeRestAndLive(page, [
    { type: 'ready', head: 'b' },
    { type: 'upsert', message: late },
  ])
  expect(caught.messages.map((item) => item.id)).toEqual(['a', 'b'])
  expect(transcriptGap(caught.messages, caught.head)).toBeNull()

  const missed = mergeRestAndLive(page, [{ type: 'ready', head: 'c' }])
  expect(transcriptGap(missed.messages, missed.head)).toBe('a')
  expect(transcriptGap([], 'c')).toBe('reload')

  const notLoaded = message('t', '', 3, { role: 'tool', body: 'notLoaded', toolName: 'edit', toolInput: null })
  const full = message('t', 'wrote it', 3, { role: 'tool', toolName: 'edit', toolInput: { path: 'a.ts' } })
  const kept = mergeRestAndLive([full], [{ type: 'upsert', message: notLoaded }])
  expect(kept.messages[0]?.content).toBe('wrote it')
  expect(kept.messages[0]?.toolInput).toEqual({ path: 'a.ts' })
})
