import { afterEach, beforeEach, expect, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { EventsContext } from '@/state/events-context'
import type { TurnChanges } from '@/types'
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

function renderCard() {
  return render(
    <EventsContext.Provider value={{ subscribe: () => () => {} }}>
      <PhoneFilesChangedCard changes={changes} turn={{ projectId: 'p1', sessionId: 's1', turnId: 'turn-1' }} />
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

test('a file on the card opens its diff in a sheet over the chat; Back goes to the list, then closes it', async () => {
  renderCard()
  const card = screen.getByRole('region', { name: '7 files changed' })
  await waitFor(() => expect(within(card).getByRole('button', { name: 'app.json' }).textContent).toContain('+15'))
  act(() => {
    fireEvent.click(within(card).getByRole('button', { name: 'app.json' }))
  })
  // A sheet, not the side panel: the chat's URL stays, and the sheet takes history entries of its own.
  const diff = await screen.findByRole('dialog', { name: 'app.json' })
  expect(within(diff).getByText('app.json', { selector: 'p' })).toBeTruthy()
  await waitFor(() => expect(window.history.state).toMatchObject({ changesSheet: 2 }))
  expect(window.location.hash).toBe('#/w/p1/s/s1')
  expect(requests).toContain('/api/projects/p1/changes/patch?turn&turn-1')

  // Back: the turn's file list, every file with its counts.
  systemBackTo({ changesSheet: 1 })
  const list = screen.getByRole('dialog', { name: '7 Files Changed' })
  const rows = within(within(list).getByRole('list', { name: 'Changed files' })).getAllByRole('button')
  expect(rows).toHaveLength(7)
  expect(rows[1]!.textContent).toContain('_tokens.scss')
  expect(rows[1]!.textContent).toContain('+102')

  // Back again: the sheet closes and the chat is where it was.
  systemBackTo(null)
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  expect(window.location.hash).toBe('#/w/p1/s/s1')
})

test('the header opens the file list; a file there opens its diff with Back to the list', async () => {
  renderCard()
  act(() => {
    fireEvent.click(screen.getByRole('button', { name: 'Review 7 changed files' }))
  })
  const list = await screen.findByRole('dialog', { name: '7 Files Changed' })
  await waitFor(() => expect(window.history.state).toMatchObject({ changesSheet: 1 }))
  act(() => {
    fireEvent.click(within(list).getByRole('button', { name: /^README\.md/ }))
  })
  const diff = screen.getByRole('dialog', { name: 'README.md' })
  expect(window.history.state).toMatchObject({ changesSheet: 2 })
  expect(within(diff).getByRole('button', { name: 'Back' })).toBeTruthy()
})

test('the desktop card is unchanged: Review and a filename still go to the Changes panel', () => {
  const opened: (string | undefined)[] = []
  render(<FilesChangedCard changes={changes} onReview={(path) => opened.push(path)} />)
  fireEvent.click(screen.getByRole('button', { name: 'Review' }))
  fireEvent.click(screen.getByRole('button', { name: 'app.json' }))
  expect(opened).toEqual([undefined, 'app.json'])
})
