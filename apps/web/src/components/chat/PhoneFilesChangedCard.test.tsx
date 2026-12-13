import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { EventsContext } from '@/state/events-context'
import type { StreamEvent, TurnChanges } from '@/types'
import { FilesChangedCard } from './FilesChangedCard'
import { PhoneFilesChangedCard } from './PhoneFilesChangedCard'

/*
 * A turn's changes on a phone (DESIGN.md → Phone → Changes): the card shows line counts at phone sizes, and a tap
 * opens the turn's changes in a sheet over the chat (a file on its diff), with Back walking back inside it.
 */

const changes: TurnChanges = {
  id: 'turn-1',
  prompt: 'Set up the styles',
  createdAt: 1,
  files: [
    'src/_mixins.scss',
    'src/_tokens.scss',
    '.gitignore',
    'app.json',
    'src/app.scss',
    'README.md',
    'src/b.ts',
  ].map((path) => ({ path })),
}

const counts: Record<string, [number, number]> = {
  'src/_mixins.scss': [32, 0],
  'src/_tokens.scss': [102, 0],
  '.gitignore': [3, 0],
  'app.json': [15, 7],
  'src/app.scss': [466, 0],
  'README.md': [9, 2],
  'src/b.ts': [1, 1],
}

const patch = Object.keys(counts)
  .map(
    (path) =>
      `diff --git a/${path} b/${path}\n--- a/${path}\n+++ b/${path}\n@@ -1,2 +1,2 @@\n-old ${path}\n+new ${path}\n same\n`,
  )
  .join('')

const realFetch = globalThis.fetch
let requests: string[] = []

beforeEach(() => {
  requests = []
  // The page's own entry under the sheet's (happy-dom's history otherwise starts at about:blank).
  window.history.pushState(null, '', 'http://localhost:3000/#/w/p1/s/s1')
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = new URL(String(input), 'http://localhost')
    requests.push(`${url.pathname}?${url.searchParams.get('mode')}&${url.searchParams.get('turn')}`)
    const body = url.pathname.endsWith('/changes/patch')
      ? { patch, truncated: false }
      : {
          git: true,
          branch: 'main',
          base: null,
          prefix: '',
          truncated: false,
          files: Object.entries(counts).map(([path, [additions, deletions]]) => ({
            path,
            additions,
            deletions,
            status: 'modified',
            binary: false,
          })),
          additions: 628,
          deletions: 10,
        }
    return new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})

afterEach(async () => {
  cleanup()
  globalThis.fetch = realFetch
  await new Promise((resolve) => setTimeout(resolve, 20))
})

function renderCard(
  turnId = 'turn-1',
  subscribe: (listener: (event: StreamEvent) => void) => () => void = () => () => {},
) {
  return render(
    <EventsContext.Provider value={{ subscribe }}>
      <PhoneFilesChangedCard changes={changes} turn={{ projectId: 'p1', sessionId: 's1', turnId }} />
    </EventsContext.Provider>,
  )
}

/** The browser's Back to an entry: the state below, then popstate (happy-dom's history.back() does neither). */
function systemBackTo(state: Record<string, unknown> | null) {
  act(() => {
    window.history.replaceState(state, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  })
}

test('on a phone the changes card shows the turn’s counts and each file’s, at phone sizes', async () => {
  renderCard()
  const card = screen.getByRole('region', { name: '7 files changed' })
  const header = within(card).getByRole('button', { name: 'Review 7 changed files' })
  expect(header.textContent).toContain('Changes 7')
  // The turn's own share of the changes, asked for in turn mode.
  await waitFor(() => expect(header.textContent).toContain('+628'))
  expect(requests).toContain('/api/projects/p1/changes?turn&turn-1')
  const tokens = within(card).getByRole('button', { name: '_tokens.scss' })
  expect(tokens.textContent).toContain('+102')
  // Rows at least 48px, names in Body.
  expect(tokens.querySelector('.min-h-12')).toBeTruthy()
  expect(tokens.querySelector('.text-body')?.textContent).toBe('_tokens.scss')
  // Five files, then "2 more".
  expect(
    within(card)
      .getAllByRole('button')
      .map((button) => button.textContent),
  ).toContain('2 more')
})

test('a file on the card opens the sheet over the chat with that file’s diff open; Back closes it', async () => {
  renderCard()
  const card = screen.getByRole('region', { name: '7 files changed' })
  await waitFor(() => expect(within(card).getByRole('button', { name: 'app.json' }).textContent).toContain('+15'))
  act(() => {
    fireEvent.click(within(card).getByRole('button', { name: 'app.json' }))
  })
  // A sheet, not the side panel: the chat's URL stays, and the sheet takes one history entry of its own.
  const sheet = await screen.findByRole('dialog', { name: 'Changes' })
  expect(within(sheet).getByRole('button', { name: 'app.json' }).getAttribute('aria-expanded')).toBe('true')
  expect(within(sheet).getByRole('region', { name: 'Diff of app.json' })).toBeTruthy()
  await waitFor(() => expect(window.history.state).toMatchObject({ changesSheet: 1 }))
  expect(window.location.hash).toBe('#/w/p1/s/s1')
  await waitFor(() => expect(requests).toContain('/api/projects/p1/changes/patch?turn&turn-1'))

  // The same page lists every file with its counts; only the one tapped is open.
  const rows = within(within(sheet).getByRole('list', { name: 'Changed files' })).getAllByRole('listitem')
  expect(rows).toHaveLength(7)
  expect(rows[1]!.textContent).toContain('_tokens.scss')
  expect(rows[1]!.textContent).toContain('+102')
  expect(within(rows[1]!).getByRole('button', { name: '_tokens.scss' }).getAttribute('aria-expanded')).toBe('false')

  // Back: the sheet closes and the chat is where it was.
  systemBackTo(null)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(window.location.hash).toBe('#/w/p1/s/s1')
})

test('the header opens the file list; a file there opens its diff in place, with no page of its own', async () => {
  renderCard()
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Review 7 changed files' }))
  })
  const sheet = await screen.findByRole('dialog', { name: 'Changes' })
  await waitFor(() => expect(window.history.state).toMatchObject({ changesSheet: 1 }))
  const readme = within(sheet).getByRole('button', { name: 'README.md' })
  expect(readme.getAttribute('aria-expanded')).toBe('false')
  act(() => {
    fireEvent.click(readme)
  })
  expect(readme.getAttribute('aria-expanded')).toBe('true')
  expect(within(sheet).getByRole('region', { name: 'Diff of README.md' })).toBeTruthy()
  // Still the one page: no history entry for the diff, and the sheet keeps Close rather than Back.
  expect(window.history.state).toMatchObject({ changesSheet: 1 })
  expect(within(sheet).queryByRole('button', { name: 'Back' })).toBeNull()
  expect(within(sheet).getByRole('button', { name: 'Close' })).toBeTruthy()
  act(() => {
    fireEvent.click(readme)
  })
  expect(readme.getAttribute('aria-expanded')).toBe('false')
  expect(within(sheet).queryByRole('region', { name: 'Diff of README.md' })).toBeNull()
})

test('the desktop card is unchanged: Review and a filename still go to the Changes panel', () => {
  const opened: (string | undefined)[] = []
  render(<FilesChangedCard changes={changes} onReview={(path) => opened.push(path)} />)
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  fireEvent.click(screen.getByRole('button', { name: 'app.json' }))
  expect(opened).toEqual([undefined, 'app.json'])
})

test('Expand All opens every file in place and Collapse All closes them', async () => {
  renderCard()
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Review 7 changed files' }))
  })
  const sheet = await screen.findByRole('dialog', { name: 'Changes' })
  const list = within(sheet).getByRole('list', { name: 'Changed files' })
  const expandedRows = () =>
    within(list)
      .getAllByRole('listitem')
      .map((row) => row.querySelector('button')!.getAttribute('aria-expanded'))
  act(() => {
    fireEvent.click(within(sheet).getByRole('button', { name: 'Expand All' }))
  })
  expect(expandedRows()).toEqual(Array(7).fill('true'))
  act(() => {
    fireEvent.click(within(sheet).getByRole('button', { name: 'Collapse All' }))
  })
  expect(expandedRows()).toEqual(Array(7).fill('false'))
})

test('an open file says its diff is loading until the patch arrives, never that it was left out', async () => {
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const stub = globalThis.fetch
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).includes('/changes/patch')) await held
    return stub(input, init)
  }) as typeof fetch

  renderCard('turn-slow')
  const card = screen.getByRole('region', { name: '7 files changed' })
  await waitFor(() => expect(within(card).getByRole('button', { name: 'app.json' }).textContent).toContain('+15'))
  act(() => {
    fireEvent.click(within(card).getByRole('button', { name: 'app.json' }))
  })
  const sheet = await screen.findByRole('dialog', { name: 'Changes' })
  // The list is already there from the card; only the diff waits.
  const diff = within(sheet).getByRole('region', { name: 'Diff of app.json' })
  expect(diff.textContent).toContain('Loading diff…')
  expect(diff.textContent).not.toContain('left out')
  release()
  await waitFor(
    () =>
      expect(within(sheet).getByRole('region', { name: 'Diff of app.json' }).textContent).not.toContain(
        'Loading diff…',
      ),
    {
      timeout: 3000,
    },
  )
  expect(within(sheet).getByRole('region', { name: 'Diff of app.json' }).textContent).not.toContain('left out')
})

test('a turn’s counts are asked for once however many show them, and again only after a turn in the project ends', async () => {
  const listeners: ((event: StreamEvent) => void)[] = []
  const subscribe = (listener: (event: StreamEvent) => void) => {
    listeners.push(listener)
    return () => {
      listeners.splice(listeners.indexOf(listener), 1)
    }
  }
  const asked = () => requests.filter((request) => request === '/api/projects/p1/changes?turn&turn-once').length

  const first = renderCard('turn-once', subscribe)
  renderCard('turn-once', subscribe)
  await waitFor(() =>
    expect(screen.getAllByRole('button', { name: 'Review 7 changed files' })[1]!.textContent).toContain('+628'),
  )
  expect(asked()).toBe(1)

  // Scrolled away and back (unmounted, mounted again): shown at once, not asked again.
  first.unmount()
  renderCard('turn-once', subscribe)
  expect(screen.getAllByRole('button', { name: 'Review 7 changed files' })[1]!.textContent).toContain('+628')
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(asked()).toBe(1)

  // A turn in another project changes nothing here; one in this project reloads, once.
  act(() => {
    for (const listener of listeners) {
      listener({ type: 'session', session: { projectId: 'p2', status: 'settled' } } as StreamEvent)
    }
  })
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(asked()).toBe(1)
  act(() => {
    for (const listener of listeners) {
      listener({ type: 'session', session: { projectId: 'p1', status: 'settled' } } as StreamEvent)
    }
  })
  await waitFor(() => expect(asked()).toBe(2))
  await new Promise((resolve) => setTimeout(resolve, 20))
  expect(asked()).toBe(2)
})
