import { describe, expect, test } from 'bun:test'
import type { Message } from '@/types'
import { queuedFor } from './QueuedMessages'

/**
 * The strip above the composer lists the messages sent while the agent was working, in the order they
 * will be delivered (docs/plan/lody-m1.md, L1). A steer goes in when the running step finishes; a
 * follow-up waits for the end of the turn.
 */

const message = (id: string, queued: Message['queued'], content = id) =>
  ({ id, content, queued, attachments: [] }) as Message

describe('the queued messages strip', () => {
  test('keeps the steer messages before the follow-ups, each in the order sent', () => {
    const list = [message('a', 'followUp'), message('b', 'steer'), message('c', 'followUp'), message('d', 'steer')]
    expect(queuedFor(list).map((item) => item.id)).toEqual(['b', 'd', 'a', 'c'])
  })

  test('leaves out delivered and dropped messages', () => {
    const list = [{ ...message('a', 'steer'), queued: undefined }, message('b', 'dropped'), message('c', 'steer')]
    expect(queuedFor(list).map((item) => item.id)).toEqual(['c'])
  })

  test('an empty list has nothing to show', () => {
    expect(queuedFor([])).toEqual([])
  })
})
