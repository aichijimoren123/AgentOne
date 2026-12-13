import { afterEach, describe, expect, test } from 'bun:test'
import { createSession, listBranches, listChanges, listProjectFiles, openShell, readChangedFile } from './endpoints'

/**
 * What the browser asks for a chat in its own worktree (docs/plan/lody-m2.md §4): `worktree: true` when
 * it is made, and `session` on every Files, Changes and terminal request about that chat's folder.
 */

const realFetch = globalThis.fetch
let sent: { url: string; body: unknown }[]

function capture(reply: unknown) {
  sent = []
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost:3000')
    sent.push({ url: `${url.pathname}${url.search}`, body: init?.body ? JSON.parse(String(init.body)) : undefined })
    return new Response(JSON.stringify(reply), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
}

afterEach(() => {
  globalThis.fetch = realFetch
})

describe('a new chat', () => {
  test('asks for a worktree only when chosen', async () => {
    capture({ session: { id: 's1' } })
    await createSession('p1', 'ask', { worktree: true })
    await createSession('p1', 'full')
    await createSession('p1')
    expect(sent.map((item) => item.body)).toEqual([
      { projectId: 'p1', worktree: true },
      { projectId: 'p1', approvalMode: 'full' },
      { projectId: 'p1' },
    ])
  })
})

describe('a new chat from another branch', () => {
  test('names the branch its worktree starts from, and only with a worktree', async () => {
    capture({ session: { id: 's1' } })
    await createSession('p1', 'ask', { worktree: true, base: 'feature/x' })
    await createSession('p1', 'ask', { worktree: false, base: 'feature/x' })
    expect(sent.map((item) => item.body)).toEqual([
      { projectId: 'p1', worktree: true, worktreeBase: 'feature/x' },
      { projectId: 'p1' },
    ])
  })

  test('lists the project’s branches', async () => {
    capture({ current: 'main', branches: ['main', 'feature/x'] })
    expect(await listBranches('p 1')).toEqual(['main', 'feature/x'])
    expect(sent[0]?.url).toBe('/api/projects/p%201/branches')
  })
})

describe('the side panel’s requests', () => {
  test('name the chat whose worktree they read, and nothing for the project folder', async () => {
    capture({ entries: [], truncated: false })
    await listProjectFiles({ projectId: 'p1', chatId: 's1' }, 'src')
    await listProjectFiles({ projectId: 'p1', chatId: null }, 'src')
    expect(sent.map((item) => item.url)).toEqual([
      '/api/projects/p1/files?path=src&session=s1',
      '/api/projects/p1/files?path=src',
    ])
  })

  test('Changes sends the chat in every mode, not only for a turn', async () => {
    capture({ git: false })
    await listChanges('p1', { mode: 'branch', sessionId: 's1' })
    await readChangedFile('p1', 'branch', 'a.ts', undefined, 's1')
    expect(sent.map((item) => item.url)).toEqual([
      '/api/projects/p1/changes?mode=branch&session=s1',
      '/api/projects/p1/changes/file?mode=branch&path=a.ts&session=s1',
    ])
  })

  test('a terminal for a worktree chat opens there', async () => {
    capture({ shell: { id: 'sh1' } })
    await openShell({ projectId: 'p1', chatId: 's1' }, { cols: 80, rows: 24 })
    await openShell({ projectId: 'p1', chatId: null }, { cols: 80, rows: 24 })
    expect(sent.map((item) => item.body)).toEqual([
      { cols: 80, rows: 24, sessionId: 's1' },
      { cols: 80, rows: 24 },
    ])
  })
})
