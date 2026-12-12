import { expect, test } from 'bun:test'
import { fauxAssistantMessage, fauxText, fauxToolCall } from '@earendil-works/pi-ai'
import { SessionManager } from '@earendil-works/pi-coding-agent'
import { forkPoint, forkTitle, latestForkPoint } from './fork.ts'

function user(text: string) {
  return { role: 'user' as const, content: [{ type: 'text' as const, text }], timestamp: Date.now() }
}

function toolResult(id: string) {
  return {
    role: 'toolResult' as const,
    toolCallId: id,
    toolName: 'bash',
    content: [{ type: 'text' as const, text: 'ok' }],
    isError: false,
    timestamp: Date.now(),
  }
}

test('a fork from any row of a turn ends where that turn ends', () => {
  const session = SessionManager.inMemory('/tmp')
  session.appendMessage(user('first'))
  const asking = session.appendMessage(
    fauxAssistantMessage([fauxText('Let me look.'), fauxToolCall('bash', { command: 'ls' }, { id: 'call_1' })], {
      stopReason: 'toolUse',
    }),
  )
  session.appendMessage(toolResult('call_1'))
  const answer = session.appendMessage(fauxAssistantMessage('Done.'))
  session.appendMessage(user('second'))
  const last = session.appendMessage(fauxAssistantMessage('Again.'))

  const branch = session.getBranch()
  expect(forkPoint(branch, asking)).toEqual({ ok: true, leafId: answer, lastOnBranch: false })
  expect(forkPoint(branch, answer)).toEqual({ ok: true, leafId: answer, lastOnBranch: false })
  expect(forkPoint(branch, last)).toEqual({ ok: true, leafId: last, lastOnBranch: true })
  expect(forkPoint(branch, 'missing').ok).toBe(false)
})

test('a turn still waiting on a tool cannot be forked', () => {
  const session = SessionManager.inMemory('/tmp')
  session.appendMessage(user('first'))
  const asking = session.appendMessage(
    fauxAssistantMessage([fauxToolCall('bash', { command: 'ls' }, { id: 'call_1' })], { stopReason: 'toolUse' }),
  )
  expect(forkPoint(session.getBranch(), asking)).toEqual({
    ok: false,
    reason: 'Wait for this turn to finish before forking from it.',
  })
})

test('forking the whole chat ends at its latest turn, or the one before it while a turn runs', () => {
  const session = SessionManager.inMemory('/tmp')
  expect(latestForkPoint(session.getBranch(), false)).toEqual({ ok: false, reason: 'There is nothing to fork yet.' })
  session.appendMessage(user('first'))
  expect(latestForkPoint(session.getBranch(), true).ok).toBe(false)
  const first = session.appendMessage(fauxAssistantMessage('One.'))
  session.appendMessage(user('second'))
  const asking = session.appendMessage(
    fauxAssistantMessage([fauxToolCall('bash', { command: 'ls' }, { id: 'call_1' })], { stopReason: 'toolUse' }),
  )

  const branch = session.getBranch()
  // The second turn is still running: the fork stops after the first.
  expect(latestForkPoint(branch, true)).toEqual({ ok: true, leafId: first, lastOnBranch: false })
  session.appendMessage(toolResult('call_1'))
  const done = session.appendMessage(fauxAssistantMessage('Two.'))
  expect(latestForkPoint(session.getBranch(), false)).toEqual({ ok: true, leafId: done, lastOnBranch: true })
  expect(asking).toBeTruthy()
})

test('a fork is named after its chat, marked once', () => {
  expect(forkTitle('Fix the build')).toBe('Fix the build (fork)')
  expect(forkTitle('Fix the build (fork)')).toBe('Fix the build (fork)')
  expect(forkTitle('  ')).toBe('New chat (fork)')
})
