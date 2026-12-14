import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext } from '@/state/events-context'
import type { WorktreeEntry } from '@/types'
import { WorktreesSection } from './WorktreesSection'

/*
 * Settings → Worktrees: each worktree with the space it takes, and releasing one by hand after a confirm.
 * Nothing releases by itself.
 */

const MB = 1024 * 1024

const chatWorktree: WorktreeEntry = {
  root: '/data/worktrees/app/abcdef12',
  branch: 'desk/abcdef12',
  projectName: 'app',
  sessions: [{ id: 's1', title: 'Fix login' }],
  bytes: 300 * MB,
  lastActiveAt: Date.now() - 3 * 24 * 3_600_000,
  inUse: false,
}

const busyWorktree: WorktreeEntry = {
  ...chatWorktree,
  root: '/data/worktrees/app/busy1234',
  branch: 'desk/busy1234',
  sessions: [{ id: 's2', title: 'Running tests' }],
  bytes: 20 * MB,
  inUse: true,
}

const lostFolder: WorktreeEntry = {
  root: '/data/worktrees/app/lost1234',
  branch: null,
  projectName: null,
  sessions: [],
  bytes: MB,
  lastActiveAt: 1,
  inUse: false,
}

type Call = { method: string; path: string; body: unknown }
let calls: Call[] = []
let worktrees: WorktreeEntry[] = []
const realFetch = globalThis.fetch

beforeEach(() => {
  calls = []
  worktrees = [chatWorktree, busyWorktree, lostFolder]
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path: url.pathname, body })
    const reply = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
    if (method === 'GET' && url.pathname === '/api/worktrees') return reply({ worktrees })
    if (method === 'POST' && url.pathname === '/api/worktrees/release') {
      const entry = worktrees.find((item) => item.root === body.root)
      worktrees = worktrees.filter((item) => item.root !== body.root)
      return reply({ released: { root: body.root, branch: entry?.branch ?? null, saved: true, sessions: [] } })
    }
    return reply({ error: 'Not found.' }, 404)
  }) as typeof fetch
})

afterEach(() => {
  cleanup()
  globalThis.fetch = realFetch
})

/** Rendered inside an awaited `act`, so the section's first read of the list (a suspended promise) resolves. */
async function renderSection() {
  const chat = { openSession: () => {} } as unknown as ChatContextValue
  await act(async () => {
    render(
      <EventsContext.Provider value={{ subscribe: () => () => {} }}>
        <ChatContext.Provider value={chat}>
          <WorktreesSection />
        </ChatContext.Provider>
      </EventsContext.Provider>,
    )
  })
}

test('lists each worktree with its size and the total', async () => {
  await renderSection()
  expect(await screen.findByText('Fix login')).toBeTruthy()
  expect(screen.getByRole('heading', { name: 'Worktrees · 321.0 MB' })).toBeTruthy()
  expect(screen.getByText('desk/abcdef12')).toBeTruthy()
  expect(screen.getAllByText(/300\.0 MB · app · Active 3 days ago/).length).toBeGreaterThan(0)
  expect(screen.getByText('Unknown folder')).toBeTruthy()
})

test('releasing asks first, then frees the folder and says where the work went', async () => {
  await renderSection()
  await screen.findByText('Fix login')
  fireEvent.click(screen.getAllByRole('button', { name: 'Release' })[0]!)
  expect(calls.some((call) => call.method === 'POST')).toBe(false)
  fireEvent.click(screen.getByRole('button', { name: 'Release 300.0 MB' }))
  expect(await screen.findByText('Freed 300.0 MB. Work left in it was committed to desk/abcdef12.')).toBeTruthy()
  expect(calls.find((call) => call.method === 'POST')).toEqual({
    method: 'POST',
    path: '/api/worktrees/release',
    body: { root: chatWorktree.root },
  })
  await waitFor(() => expect(screen.queryByText('Fix login')).toBeNull())
})

test('a worktree in use cannot be released, and a folder git lost is deleted only as unsaved', async () => {
  await renderSection()
  await screen.findByText('Running tests')
  const releases = screen.getAllByRole('button', { name: 'Release' }) as HTMLButtonElement[]
  expect(releases[1]?.disabled).toBe(true)

  fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
  fireEvent.click(screen.getByRole('button', { name: 'Delete, unsaved' }))
  await waitFor(() =>
    expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ root: lostFolder.root, discard: true }),
  )
})

test('there is no automatic release: the page only lists, and releases when asked', async () => {
  await renderSection()
  await screen.findByText('Fix login')
  expect(screen.queryByRole('radiogroup')).toBeNull()
  expect(screen.queryByText(/idle/i)).toBeNull()
  expect(calls).toEqual([{ method: 'GET', path: '/api/worktrees', body: undefined }])
})
