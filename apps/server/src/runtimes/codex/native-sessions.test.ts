import { expect, test } from 'bun:test'
import { join } from 'node:path'
import { createAppServer } from './app-server.ts'
import { rowsOf } from './items.ts'
import type { ThreadItem } from './protocol.ts'

// Replay the read side without installing Codex in CI. The opt-in probe checks the real writer lock.
test('an external thread is readable while another process owns it; a summary is not a transcript', async () => {
  const server = createAppServer(['bun', join(import.meta.dir, '../../fixtures/fake-codex.ts'), '--native'], {
    isInUse: () => false,
    onNotification() {},
    async onRequest(method) {
      throw new Error(method)
    },
  })
  const { request, closed } = await server.connect()
  try {
    const filters = { currentAccountOnly: true, useStateDbOnly: true }
    expect(await request('thread/list', { ...filters, cwd: '/fixture' })).toMatchObject({ data: [] })
    const list = await request<{ data: { id: string }[] }>('thread/list', { ...filters, cwd: '/fixture/work' })
    expect(list.data).toHaveLength(1)
    const threadId = list.data[0]!.id
    expect(await request('thread/read', { threadId })).toMatchObject({
      thread: { status: { type: 'notLoaded' }, turns: [] },
    })
    const latest = await request<{ nextCursor: string }>('thread/turns/list', { threadId, limit: 1 })
    expect(latest).toMatchObject({ data: [{ status: 'interrupted', items: [{ id: 'u2' }] }] })
    const older = await request<{ data: { id: string }[] }>('thread/turns/list', {
      threadId,
      cursor: latest.nextCursor,
      limit: 1,
    })
    expect(older).toMatchObject({
      data: [{ items: [{ type: 'userMessage', id: 'u1' }, { type: 'agentMessage' }] }],
      nextCursor: null,
    })
    const { data } = await request<{ data: { item: ThreadItem }[] }>('thread/items/list', {
      threadId,
      turnId: older.data[0]!.id,
    })
    expect(data.flatMap(({ item }) => rowsOf(item))).toMatchObject([
      { key: 'patch:0', toolStatus: 'denied' },
      { key: 'patch:1', toolStatus: 'denied' },
      { key: 'm1', role: 'assistant' },
    ])
    await expect(request('thread/resume', { threadId, excludeTurns: true })).rejects.toThrow('active writer')
  } finally {
    server.stop()
    await closed
  }
})
