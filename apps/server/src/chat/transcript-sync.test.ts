import { expect, test } from 'bun:test'
import { mergeSnapshot, orderMessages, replaceProjection, upsertMessage } from '../../../web/src/lib/transcript'
import type { MessageDTO } from '../types.ts'

function message(id: string, content: string, group = 1, position = 0): MessageDTO {
  return {
    id,
    sessionId: 's',
    role: 'assistant',
    content,
    attachments: [],
    toolName: null,
    toolInput: null,
    toolStatus: null,
    status: 'streaming',
    createdAt: 100 - position,
    order: { group, position },
    projection: { sourceId: 'source', sourceEntryId: null, key: id },
  }
}

test('upsert accepts an authoritative shorter replacement instead of stale longer text', () => {
  expect(upsertMessage([message('a', 'long old text')], message('a', 'long'))[0].content).toBe('long')
})

test('projection replacement retracts old rows, binds entry IDs and changes order atomically', () => {
  const a = message('a', 'before', 1, 0)
  const unrelated = { ...message('other', 'other', 2), projection: undefined }
  const b = message('b', 'new', 1, 3)
  b.projection = { sourceId: 'source', sourceEntryId: 'persisted-entry', key: 'b' }
  const event = { sourceId: 'source', messages: [b], retractedIds: ['a'] }
  const next = replaceProjection([a, unrelated], event)
  expect(orderMessages(next).map((row) => row.id)).toEqual(['b', 'other'])
  expect(next.find((row) => row.id === 'b')?.projection?.sourceEntryId).toBe('persisted-entry')
  expect(replaceProjection(next, event)).toEqual(next)
  expect(replaceProjection(next, { sourceId: 'source', messages: [], retractedIds: ['b'] })).toEqual([unrelated])
})

test('authoritative reconnect snapshots cannot resurrect provisional rows absent on the server', () => {
  expect(
    mergeSnapshot([message('retracted', 'duplicate')], [message('final', 'visible')]).map((row) => row.id),
  ).toEqual(['final'])
})

test('projection order wins over createdAt and arrival/completion order', () => {
  expect(
    orderMessages([
      message('tail', 'tail', 1, 9),
      message('next-source', 'next', 2),
      message('first', 'first', 1, 1),
    ]).map((row) => row.id),
  ).toEqual(['first', 'tail', 'next-source'])
})
