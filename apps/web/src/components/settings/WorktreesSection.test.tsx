import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext, type StreamEvent } from '@/state/events-context'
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
/** Reads of the list wait on this. */
let answer: Promise<void> = Promise.resolve()
/** A release answers once this is done: the files are deleted. */
let deleted: Promise<void> = Promise.resolve()
const listeners = new Set<(event: StreamEvent) => void>()
const emit = (event: StreamEvent) => act(async () => listeners.forEach((listener) => listener(event)))
const realFetch = globalThis.fetch

beforeEach(() => {
  calls = []
  worktrees = [chatWorktree, busyWorktree, lostFolder]
  answer = Promise.resolve()
  deleted = Promise.resolve()
  listeners.clear()
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://localhost')
    const method = init?.method ?? 'GET'
    const body = init?.body ? JSON.parse(String(init.body)) : undefined
    calls.push({ method, path: url.pathname, body })
    const reply = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), { status, headers: { 'content-type': 'application/json' } })
    if (method === 'GET' && url.pathname === '/api/worktrees') {
      // What was there when it was asked, however late the answer.
      const found = worktrees
      await answer
      return reply({ worktrees: found })
    }
    if (method === 'POST' && url.pathname === '/api/worktrees/release') {
      const entry = worktrees.find((item) => item.root === body.root)
      if (!entry) return reply({ error: 'That worktree is already gone.' }, 409)
      worktrees = worktrees.filter((item) => item.root !== body.root)
      await deleted
      return reply({ released: { root: body.root, branch: entry.branch, saved: true, sessions: [] } })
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
  const subscribe = (listener: (event: StreamEvent) => void) => {
    listeners.add(listener)
    return () => listeners.delete(listener)
  }
  await act(async () => {
    render(
      <EventsContext.Provider value={{ subscribe }}>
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

test('a released worktree is gone from the list and the total by the time the page says so', async () => {
  await renderSection()
  await screen.findByText('Fix login')
  fireEvent.click(screen.getAllByRole('button', { name: 'Release' })[0]!)
  fireEvent.click(screen.getByRole('button', { name: 'Release 300.0 MB' }))
  await screen.findByText(/^Freed 300\.0 MB\./)
  expect(screen.queryByText('Fix login')).toBeNull()
  expect(screen.getByRole('heading', { name: 'Worktrees · 21.0 MB' })).toBeTruthy()
})

test('what happens elsewhere shows here: a worktree released, a chat that finished', async () => {
  await renderSection()
  await screen.findByText('Fix login')
  worktrees = [{ ...busyWorktree, inUse: false }]
  await emit({ type: 'worktrees' })
  expect(screen.queryByText('Fix login')).toBeNull()
  expect((screen.getByRole('button', { name: 'Release' }) as HTMLButtonElement).disabled).toBe(false)

  worktrees = [busyWorktree]
  await emit({ type: 'tasks' })
  expect((screen.getByRole('button', { name: 'Release' }) as HTMLButtonElement).disabled).toBe(true)
})

test('an older answer that comes in late does not bring a released worktree back', async () => {
  await renderSection()
  await screen.findByText('Fix login')
  let finish = () => {}
  answer = new Promise((resolve) => (finish = resolve))
  await emit({ type: 'hello' })
  answer = Promise.resolve()
  worktrees = [busyWorktree]
  await emit({ type: 'worktrees' })
  await act(async () => finish())
  expect(screen.queryByText('Fix login')).toBeNull()
  expect(screen.getByText('Running tests')).toBeTruthy()
})

test('a release that fails says why and reads the list again', async () => {
  await renderSection()
  await screen.findByText('Fix login')
  // Removed by hand on the host since the list was read.
  worktrees = [busyWorktree, lostFolder]
  fireEvent.click(screen.getAllByRole('button', { name: 'Release' })[0]!)
  fireEvent.click(screen.getByRole('button', { name: 'Release 300.0 MB' }))
  expect((await screen.findByRole('alert')).textContent).toBe('That worktree is already gone.')
  expect(screen.queryByText('Fix login')).toBeNull()
})

test('the list shows before the sizes do, and the total once all of them are in', async () => {
  worktrees = [{ ...chatWorktree, bytes: null }, lostFolder]
  await renderSection()
  expect(await screen.findByText('Fix login')).toBeTruthy()
  expect(screen.getAllByText(/Measuring… · app/).length).toBeGreaterThan(0)
  expect(screen.getByRole('heading', { name: 'Worktrees' })).toBeTruthy()

  worktrees = [chatWorktree, lostFolder]
  await emit({ type: 'worktrees' })
  expect(screen.getByRole('heading', { name: 'Worktrees · 301.0 MB' })).toBeTruthy()
})

test('a released folder whose files could not be deleted says why, and can be tried again', async () => {
  const stuck = 'node_modules/pkg/file: Permission denied'
  const folder = '/data/worktrees/.trash/abcdef12.1'
  worktrees = [{ ...lostFolder, root: folder, stuck }]
  await renderSection()
  expect(await screen.findByText('Released folder')).toBeTruthy()
  expect(screen.getAllByText(new RegExp(`Some files could not be deleted: ${stuck}`)).length).toBeGreaterThan(0)
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  await screen.findByText('Freed 1.0 MB.')
  expect(calls.find((call) => call.method === 'POST')?.body).toEqual({ root: folder })
  expect(screen.queryByText('Released folder')).toBeNull()
})

test('nothing is called freed while the files are still being deleted, and other rows can be used', async () => {
  await renderSection()
  await screen.findByText('Fix login')
  let finish = () => {}
  deleted = new Promise((resolve) => (finish = resolve))
  fireEvent.click(screen.getAllByRole('button', { name: 'Release' })[0]!)
  fireEvent.click(screen.getByRole('button', { name: 'Release 300.0 MB' }))
  await emit({ type: 'worktrees' })
  expect(screen.queryByText('Fix login')).toBeNull()
  expect(screen.getByRole('status').textContent).toBe('Deleting its files…')
  expect((screen.getByRole('button', { name: 'Delete' }) as HTMLButtonElement).disabled).toBe(false)
  await act(async () => finish())
  expect((await screen.findByRole('status')).textContent).toMatch(/^Freed 300\.0 MB\./)
})
