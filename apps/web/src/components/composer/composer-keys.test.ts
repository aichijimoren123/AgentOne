import { expect, test } from 'bun:test'
import { enterSends, midTurnDelivery } from './composer-keys'

const enter = { key: 'Enter', shiftKey: false, isComposing: false }

test('Enter sends from a hardware keyboard', () => {
  expect(enterSends(enter, false)).toBe(true)
})

test('Shift+Enter and an IME candidate add a line instead of sending', () => {
  expect(enterSends({ ...enter, shiftKey: true }, false)).toBe(false)
  expect(enterSends({ ...enter, isComposing: true }, false)).toBe(false)
})

test('Return on a touch keyboard adds a line instead of sending', () => {
  expect(enterSends(enter, true)).toBe(false)
})

test('other keys never send', () => {
  expect(enterSends({ ...enter, key: 'a' }, false)).toBe(false)
})

test('a message sent mid-turn says how it joins the turn', () => {
  // Enter queues it for the end of the turn: it waits under Queued, where it can be sent now or deleted.
  expect(midTurnDelivery({ key: 'Enter', shiftKey: false, isComposing: false, metaKey: false, ctrlKey: false })).toBe(
    'followUp',
  )
  // ⌘/Ctrl+Enter sends it now, as the Queue sheet's up arrow does: in once the running step finishes.
  expect(midTurnDelivery({ key: 'Enter', shiftKey: false, isComposing: false, metaKey: true, ctrlKey: false })).toBe(
    'steer',
  )
  expect(midTurnDelivery({ key: 'Enter', shiftKey: false, isComposing: false, metaKey: false, ctrlKey: true })).toBe(
    'steer',
  )
})
