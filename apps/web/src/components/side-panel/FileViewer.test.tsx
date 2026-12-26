import { afterEach, beforeEach, expect, test } from 'bun:test'
import { cleanup, render, screen } from '@testing-library/react'
import { EventsContext } from '@/state/events-context'
import type { LineFocus } from '@/state/side-panel-store'
import { FileViewer } from './FileViewer'

const realFetch = globalThis.fetch

beforeEach(() => {
  const content = Array.from({ length: 50 }, (_, index) => `row ${index + 1}`).join('\n')
  globalThis.fetch = (async () =>
    new Response(JSON.stringify({ path: 'notes.txt', size: content.length, content }), {
      headers: { 'content-type': 'application/json' },
    })) as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
  globalThis.fetch = realFetch
})

const view = (focus?: LineFocus) => (
  <EventsContext.Provider value={{ subscribe: () => () => {} }}>
    <FileViewer scope={{ projectId: 'p' }} path="notes.txt" reloadToken={0} focus={focus} />
  </EventsContext.Provider>
)
const marked = () => [...document.querySelectorAll('[data-marked]')].map((row) => row.textContent)
const scroller = () => document.querySelector<HTMLElement>('.overflow-auto')!

test('a link to a line marks it and scrolls there once', async () => {
  const { rerender } = render(view({ line: 40, nonce: 1 }))
  await screen.findByText('row 40')
  expect(marked()).toEqual(['40row 40'])
  expect(scroller().scrollTop).toBe(39 * 20)

  scroller().scrollTop = 0
  rerender(view({ line: 40, nonce: 1 }))
  expect(scroller().scrollTop).toBe(0)
  rerender(view({ line: 40, nonce: 2 }))
  expect(scroller().scrollTop).toBe(39 * 20)
})

test('a line past the end lands on the last one; no line marks nothing', async () => {
  const { rerender } = render(view({ line: 999, nonce: 1 }))
  await screen.findByText('row 50')
  expect(marked()).toEqual(['50row 50'])
  rerender(view())
  expect(marked()).toEqual([])
})
