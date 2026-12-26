import { expect, test } from 'bun:test'
import { fauxAssistantMessage, fauxToolCall } from '@earendil-works/pi-ai'
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { estimateContextTokens, summarizeBranch } from './context-usage.ts'

function usage(input: number, output: number, cacheRead = 0, cacheWrite = 0, cost = 0) {
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    totalTokens: input + output + cacheRead + cacheWrite,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: cost },
  }
}

function reply(text: string, tokens: ReturnType<typeof usage>, stopReason: 'stop' | 'aborted' = 'stop') {
  return { ...fauxAssistantMessage(text, { stopReason }), usage: tokens }
}

function user(text: string) {
  return { role: 'user' as const, content: [{ type: 'text' as const, text }], timestamp: Date.now() }
}

test('summarizes the last finished reply, the totals and the compactions of a branch', () => {
  const session = SessionManager.inMemory('/tmp')
  session.appendMessage(user('one'))
  session.appendMessage(reply('first', usage(1_000, 200, 0, 1_000, 0.01)))
  session.appendMessage(user('two'))
  session.appendMessage(reply('second', usage(100, 300, 2_000, 50, 0.02)))
  session.appendMessage(user('three'))
  session.appendMessage(reply('cut off', usage(10, 5), 'aborted'))

  const summary = summarizeBranch(session.getBranch())
  // The aborted reply still costs, but it is not the last reply the next request builds on.
  expect(summary.lastResponse).toEqual({ input: 100, output: 300, cacheRead: 2_000, cacheWrite: 50 })
  expect(summary.totals).toEqual({ input: 1_110, output: 505, cacheRead: 2_000, cacheWrite: 1_050, cost: 0.03 })
  expect(summary.compactions).toBe(0)
})

test('estimates the context from the last reply plus whatever came after it', () => {
  const session = SessionManager.inMemory('/tmp')
  expect(estimateContextTokens(session.getBranch())).toBe(0)
  session.appendMessage(user('hello'))
  session.appendMessage(reply('hi', usage(500, 100, 400)))
  expect(estimateContextTokens(session.getBranch())).toBe(1_000)
  session.appendMessage(user('x'.repeat(400)))
  expect(estimateContextTokens(session.getBranch())).toBe(1_100)
})

test('the context size is unknown after a compaction until the next reply', () => {
  const session = SessionManager.inMemory('/tmp')
  session.appendMessage(user('hello'))
  const kept = session.appendMessage(reply('hi', usage(500, 100)))
  session.appendCompaction('summary', kept, 600)
  expect(estimateContextTokens(session.getBranch())).toBeNull()
  expect(summarizeBranch(session.getBranch()).compactions).toBe(1)
  session.appendMessage(user('again'))
  session.appendMessage(reply('sure', usage(80, 20)))
  expect(estimateContextTokens(session.getBranch())).toBe(100)
})

test('counts the ```ui blocks still in the context', () => {
  const block = '```ui\n<Stat label="Tests" value="12" />\n```'
  const session = SessionManager.inMemory('/tmp')
  session.appendMessage(user(`mine does not count\n${block}`))
  session.appendMessage(reply(`One.\n\n${block}\n\nTwo.\n\n${block}\n\n\`\`\`ts\nconst a = 1\n\`\`\``, usage(1, 1)))
  const counted = summarizeBranch(session.getBranch()).richReplies!
  expect(counted.blocks).toBe(2)
  expect(counted.tokens).toBe(2 * Math.ceil(block.length / 4))

  const sent = { ...fauxAssistantMessage(fauxToolCall('send_message', { text: `Hi.\n${block}` })), usage: usage(1, 1) }
  const kept = session.appendMessage(sent)
  expect(summarizeBranch(session.getBranch()).richReplies!.blocks).toBe(3)

  // A compaction leaves the kept entries and whatever comes after.
  session.appendCompaction('summary', kept, 600)
  session.appendMessage(reply('```ui\n<Text>cut off', usage(1, 1)))
  expect(summarizeBranch(session.getBranch()).richReplies!.blocks).toBe(2)
})
