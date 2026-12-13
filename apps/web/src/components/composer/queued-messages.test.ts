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

  test('counts the pictures and the files a message carries apart', () => {
    const pdf = { id: 'f', mimeType: 'application/pdf', name: 'a.pdf', size: 1, path: '.agentone/attachments/f/a.pdf' }
    const png = { id: 'i', mimeType: 'image/png', name: 'a.png', size: 1 }
    const list = [{ ...message('a', 'steer'), attachments: [png, pdf, pdf] }]
    expect(queuedFor(list)).toEqual([{ id: 'a', content: 'a', queued: 'steer', images: 1, files: 2 }])
  })

  test('an empty list has nothing to show', () => {
    expect(queuedFor([])).toEqual([])
  })
})
