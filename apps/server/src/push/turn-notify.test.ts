import { beforeEach, describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createProject } from '../projects/project-store.ts'
import { createSession } from '../chat/session-store.ts'
import { openDatabase } from '../db/database.ts'
import type { PushMessage } from './push.ts'
import { approvalBody, createTurnNotifier, SHORT_TURN_MS } from './turn-notify.ts'

/**
 * When a chat earns a notification (docs/plan/lody-m1.md, L2): a turn that took long enough to look
 * away from, an approval no backgrounded turn can get past, or a failure.
 */

let dir: string
let db: ReturnType<typeof openDatabase>
let sent: PushMessage[]
let sessionId: string
let now: number

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-notify-'))
  db = openDatabase(dir, dir)
  sent = []
  now = 1_000_000
  const project = createProject(db, 'Workspace', dir)
  sessionId = createSession(db, project.id, 'Fix the parser').id
})

function notifier() {
  return createTurnNotifier({ db, notify: (message) => sent.push(message), now: () => now })
}

describe('what earns a notification', () => {
  test('a turn that took a while says it finished, naming the chat and the last thing said', () => {
    notifier().signal({ kind: 'finished', sessionId, text: 'The parser now handles `**bold**`.', startedAt: 0 })
    expect(sent).toEqual([
      { kind: 'finished', title: 'Fix the parser', body: 'The parser now handles bold.', tag: `session:${sessionId}` },
    ])
  })

  test('a short turn says nothing: whoever started it is still there', () => {
    now = 5_000
    notifier().signal({ kind: 'finished', sessionId, text: 'Done.', startedAt: 0 })
    expect(sent).toEqual([])
  })

  test('the threshold is where it says it is', () => {
    now = SHORT_TURN_MS - 1
    notifier().signal({ kind: 'finished', sessionId, text: 'Done.', startedAt: 0 })
    expect(sent).toHaveLength(0)
    now = SHORT_TURN_MS
    notifier().signal({ kind: 'finished', sessionId, text: 'Done.', startedAt: 0 })
    expect(sent).toHaveLength(1)
  })

  test('an empty reply is not worth waking a phone for', () => {
    notifier().signal({ kind: 'finished', sessionId, text: '   ', startedAt: 0 })
    expect(sent).toEqual([])
  })

  test('a failure says so', () => {
    notifier().signal({ kind: 'error', sessionId, error: 'pi turn failed: rate limited' })
    expect(sent[0]).toMatchObject({
      kind: 'error',
      title: 'Fix the parser',
      body: 'Something went wrong: pi turn failed: rate limited',
    })
  })

  test('an approval says what is waiting, and gets its own tag so a finished turn cannot hide it', () => {
    notifier().signal({ kind: 'approval', sessionId, toolName: 'bash', input: { command: 'rm -rf build' } })
    expect(sent).toEqual([
      {
        kind: 'approval',
        title: 'Fix the parser',
        body: 'Wants to run: rm -rf build',
        tag: `session:${sessionId}:approval`,
      },
    ])
  })

  test('a chat that no longer exists sends nothing', () => {
    notifier().signal({ kind: 'error', sessionId: 'sess_gone', error: 'x' })
    expect(sent).toEqual([])
  })
})

describe('what an approval names', () => {
  test('a command, then a file, then the tool it is', () => {
    expect(approvalBody('bash', { command: 'npm test' })).toBe('Wants to run: npm test')
    expect(approvalBody('edit', { path: 'src/app.ts' })).toBe('Wants to change: src/app.ts')
    expect(approvalBody('codemode', {})).toBe('Wants to use: codemode')
  })

  test('an MCP tool reads as its server and name, not its double underscores', () => {
    expect(approvalBody('mcp__github__create_issue', {})).toBe('Wants to use: github / create_issue')
  })

  test('a long command is one line and short', () => {
    const body = approvalBody('bash', { command: `echo ${'x'.repeat(200)}\nnext line` })
    expect(body.startsWith('Wants to run: echo ')).toBe(true)
    expect(body).not.toContain('\n')
    expect(body.length).toBeLessThanOrEqual('Wants to run: '.length + 80)
  })
})

test('the temporary folder goes away', () => {
  rmSync(dir, { recursive: true, force: true })
  expect(true).toBe(true)
})
