import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { setTerminal } from '@/api/endpoints'
import { resetPullRequestCache } from '@/hooks/use-pull-request'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext, type StreamEvent } from '@/state/events-context'
import type { PullRequestDetail, PullRequestFiles, PullRequestSummary, Session } from '@/types'
import { PhonePullRequestPage } from './PhonePullRequestPage'
import { middleTruncate, patchText } from './pr-look'
import { ViewPrButton } from './ViewPrButton'

/*
 * A chat's pull request on a phone (DESIGN.md → Phone → Pull request): View PR above the composer once the chat's
 * branch has one, and the page it pushes — state, title, branches, Overview / Discussion / Commits, and the files.
 */

const summary: PullRequestSummary = {
  number: 57,
  title: 'Vendor pstack 0.15.51 skills',
  url: 'https://github.com/acme/app/pull/57',
  state: 'merged',
  draft: false,
  headRefName: 'cursor/vendor-pstack-skills-31cd',
  baseRefName: 'main',
  repo: 'acme/app',
}

const HOUR = 3_600_000

const detail: PullRequestDetail = {
  ...summary,
  body: '## Summary\n\nVendors the 60 skills from the pstack plugin.',
  additions: 19791,
  deletions: 0,
  changedFiles: 2,
  author: { login: 'octo', avatarUrl: null },
  createdAt: Date.now() - 12 * HOUR,
  mergedAt: Date.now() - 9 * HOUR,
  mergedBy: { login: 'lead', avatarUrl: null },
  closedAt: Date.now() - 9 * HOUR,
  commits: [
    {
      oid: 'f2cbad6e9c6787dc',
      headline: 'chore: vendor pstack 0.15.51 skills',
      body: '',
      authoredAt: Date.now() - 12 * HOUR,
      author: { login: 'octo', avatarUrl: null },
    },
  ],
  discussion: [
    {
      id: 'r1',
      kind: 'review',
      author: { login: 'lead', avatarUrl: null },
      body: 'Ship it',
      createdAt: Date.now() - 10 * HOUR,
      reviewState: 'approved',
    },
  ],
}

const files: PullRequestFiles = {
  truncated: false,
  files: [
    {
      path: '.agents/pstack-LICENSE',
      status: 'added',
      additions: 21,
      deletions: 0,
      patch: '@@ -0,0 +1,2 @@\n+MIT License\n+Copyright (c) 2026',
    },
    {
      path: '.agents/skills/architect/SKILL.md',
      status: 'added',
      additions: 11,
      deletions: 0,
      patch: '@@ -0,0 +1 @@\n+# Architect',
    },
  ],
}

const session = { id: 's1', projectId: 'p1', title: 'Vendor pstack skills', status: 'settled' } as Session

const realFetch = globalThis.fetch
let requests: string[] = []
let answer: { pullRequest: PullRequestSummary | null }

beforeEach(() => {
  requests = []
  answer = { pullRequest: summary }
  resetPullRequestCache()
  setTerminal(null)
  window.history.pushState(null, '', 'http://localhost:3000/#/w/p1/s/s1')
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    requests.push(`${url.pathname}${url.search}`)
    const body = url.pathname.endsWith('/files')
      ? files
      : url.pathname.endsWith('/pull-request')
        ? answer
        : { pullRequest: detail }
    return new Response(JSON.stringify(body), { status: 200, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})

afterEach(async () => {
  cleanup()
  globalThis.fetch = realFetch
  await new Promise((resolve) => setTimeout(resolve, 20))
})

function wrap(
  children: React.ReactNode,
  subscribe: (listener: (event: StreamEvent) => void) => () => void = () => () => {},
) {
  const notify = mock((_message: string) => {})
  const chat = { activeSession: session, activeSessionId: session.id, notify } as unknown as ChatContextValue
  const view = render(
    <EventsContext.Provider value={{ subscribe }}>
      <ChatContext.Provider value={chat}>{children}</ChatContext.Provider>
    </EventsContext.Provider>,
  )
  return { ...view, notify }
}

test('View PR shows once the chat has a pull request, and pushes its page with a history entry', async () => {
  wrap(<ViewPrButton sessionId="s1" />)
  const button = await screen.findByRole('button', { name: 'View pull request #57, merged' })
  expect(button.textContent).toBe('View PR')
  expect(requests).toEqual(['/api/sessions/s1/pull-request'])

  fireEvent.click(button)
  await waitFor(() => expect(window.location.hash).toBe('#/w/p1/s/s1/pr'))
  expect(window.history.state).toEqual({ mobileStack: 'pr' })
})

test('View PR stays hidden without a pull request, and asks again when a turn ends', async () => {
  answer = { pullRequest: null }
  let emit: (event: StreamEvent) => void = () => {}
  wrap(<ViewPrButton sessionId="s1" />, (listener) => {
    emit = listener
    return () => {}
  })
  await waitFor(() => expect(requests).toEqual(['/api/sessions/s1/pull-request']))
  expect(screen.queryByRole('button', { name: /View pull request/ })).toBeNull()

  // The agent opened the pull request in that turn.
  answer = { pullRequest: { ...summary, state: 'open' } }
  act(() => emit({ type: 'session', session: { ...session, status: 'settled' } } as StreamEvent))
  expect(await screen.findByRole('button', { name: 'View pull request #57, open' })).toBeTruthy()
  expect(requests.at(-1)).toBe('/api/sessions/s1/pull-request?fresh=1')
})

test('the page reads state, counts, title, branches, and who merged it', async () => {
  const onBack = mock(() => {})
  wrap(<PhonePullRequestPage sessionId="s1" onBack={onBack} />)
  await screen.findByText('PR Merged and Closed')

  expect(screen.getByText('Merged')).toBeTruthy()
  expect(screen.getByText('+19,791')).toBeTruthy()
  expect(screen.getByText('2 Files', { selector: 'span' })).toBeTruthy()
  expect(screen.getByRole('heading', { name: /^Vendor pstack/ }).textContent).toBe('Vendor pstack 0.15.51 skills #57')
  expect(screen.getByText('cursor/vendor-p…ck-skills-31cd')).toBeTruthy()
  expect(screen.getByText('Merged by lead')).toBeTruthy()
  expect(screen.getByText(/^9h ago · /)).toBeTruthy()
  expect(screen.getByText('octo').parentElement?.textContent).toBe('octo opened this PR')
  expect(screen.getByRole('heading', { name: 'Summary' })).toBeTruthy()
  expect(requests).toEqual([
    '/api/sessions/s1/pull-request',
    '/api/sessions/s1/pull-request/57?repo=acme%2Fapp',
    '/api/sessions/s1/pull-request/57/files?repo=acme%2Fapp',
  ])

  fireEvent.click(screen.getByRole('button', { name: 'Back' }))
  expect(onBack).toHaveBeenCalledTimes(1)
})

test('files open their diff under the row; Expand All opens every one', async () => {
  wrap(<PhonePullRequestPage sessionId="s1" onBack={() => {}} />)
  const list = await screen.findByRole('list', { name: 'Changed files' })
  const license = within(list).getByRole('button', { name: '.agents/pstack-LICENSE' })
  expect(license.textContent).toContain('pstack-LICENSE')
  expect(license.textContent).toContain('.agents')
  expect(license.textContent).toContain('+21')
  expect(license.getAttribute('aria-expanded')).toBe('false')

  fireEvent.click(license)
  expect(license.getAttribute('aria-expanded')).toBe('true')
  expect(screen.getByRole('region', { name: 'Diff of pstack-LICENSE' })).toBeTruthy()

  fireEvent.click(screen.getByRole('button', { name: 'Expand All' }))
  expect(screen.getByRole('region', { name: 'Diff of SKILL.md' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Collapse All' }))
  expect(screen.queryByRole('region', { name: /Diff of/ })).toBeNull()
})

test('Discussion lists reviews and comments; Commits lists commits that open on GitHub', async () => {
  wrap(<PhonePullRequestPage sessionId="s1" onBack={() => {}} />)
  await screen.findByText('PR Merged and Closed')

  fireEvent.click(screen.getByRole('tab', { name: 'Discussion 1' }))
  const discussion = screen.getByRole('tabpanel', { name: 'Discussion' })
  expect(within(discussion).getByText('approved these changes')).toBeTruthy()
  expect(within(discussion).getByText('Ship it')).toBeTruthy()

  fireEvent.click(screen.getByRole('tab', { name: 'Commits 1' }))
  const commit = within(screen.getByRole('tabpanel', { name: 'Commits' })).getByRole('link')
  expect(commit.getAttribute('href')).toBe('https://github.com/acme/app/pull/57/commits/f2cbad6e9c6787dc')
  expect(commit.textContent).toContain('chore: vendor pstack 0.15.51 skills')
  expect(commit.textContent).toContain('f2cbad6')
})

test('a chat whose branch has no pull request says so', async () => {
  answer = { pullRequest: null }
  wrap(<PhonePullRequestPage sessionId="s1" onBack={() => {}} />)
  expect(await screen.findByText('This chat’s branch has no pull request.')).toBeTruthy()
})

test('helpers: a long branch keeps both ends, and a GitHub patch gets git headers', () => {
  expect(middleTruncate('main', 30)).toBe('main')
  expect(middleTruncate('cursor/vendor-pstack-skills-31cd', 20)).toBe('cursor/ven…ills-31cd')
  expect(patchText({ path: 'a.ts', status: 'added', additions: 1, deletions: 0, patch: '@@ -0,0 +1 @@\n+x' })).toBe(
    'diff --git a/a.ts b/a.ts\n--- /dev/null\n+++ b/a.ts\n@@ -0,0 +1 @@\n+x\n',
  )
  expect(
    patchText({ path: 'b.ts', oldPath: 'a.ts', status: 'renamed', additions: 1, deletions: 1, patch: '@@ -1 +1 @@' }),
  ).toBe('diff --git a/a.ts b/b.ts\n--- a/a.ts\n+++ b/b.ts\n@@ -1 +1 @@\n')
})
