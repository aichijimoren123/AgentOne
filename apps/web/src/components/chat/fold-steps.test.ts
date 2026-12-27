import { afterEach, expect, test } from 'bun:test'
import { foldFor } from './fold-steps'

/** When the steps of a turn that just ended may fold (docs/plan/turn-text-phase.md): never under the reader's eye. */

afterEach(() => {
  document.body.innerHTML = ''
})

/** A 600px list showing a turn: where its header is, how tall its steps are, and how far the list has scrolled. */
function turn({
  header,
  steps,
  scrolled,
  reply = true,
}: Record<'header' | 'steps' | 'scrolled', number> & { reply?: boolean }) {
  const place = (node: HTMLElement, top: number, height: number) => {
    node.getBoundingClientRect = () => new DOMRect(0, top, 300, height)
    return node
  }
  const div = (slot: string) => {
    const node = document.createElement('div')
    node.dataset.slot = slot
    return node
  }
  const viewport = place(div('message-scroller-viewport'), 0, 600)
  const root = place(div('trace-collapsible'), header, 20 + steps)
  const below = place(div('reply'), header + 28 + steps, 100)
  root.append(place(div('trace-collapsible-content'), header + 20, steps))
  viewport.append(root, below)
  document.body.append(viewport)
  viewport.scrollTop = scrolled
  return [root, reply ? below : null] as const
}

test('a reply below the screen is brought into view', () => {
  expect(foldFor(...turn({ header: 100, steps: 900, scrolled: 0 }), false)).toBe('reveal')
})

test('a reply on screen is held in place, if the list can scroll back by as much as the steps take', () => {
  expect(foldFor(...turn({ header: -500, steps: 700, scrolled: 900 }), false)).toBe('hold')
  expect(foldFor(...turn({ header: 40, steps: 300, scrolled: 300 }), false)).toBe('hold')
})

test('near the top of the chat the list cannot give way, so the steps stay open and the reply stays put', () => {
  expect(foldFor(...turn({ header: 100, steps: 300, scrolled: 0 }), false)).toBeNull()
})

test('steps that fill the screen are being read, and stay', () => {
  expect(foldFor(...turn({ header: -300, steps: 1500, scrolled: 2000 }), false)).toBeNull()
})

test('a turn cut in two by a message folds only once it is off the top', () => {
  expect(foldFor(...turn({ header: 40, steps: 300, scrolled: 900, reply: false }), true)).toBeNull()
  expect(foldFor(...turn({ header: -500, steps: 300, scrolled: 900, reply: false }), true)).toBe('hold')
})
