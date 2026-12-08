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
  // Enter is the quick correction: it goes in as soon as the running step allows.
  expect(midTurnDelivery({ key: 'Enter', shiftKey: false, isComposing: false, metaKey: false, ctrlKey: false })).toBe(
    'steer',
  )
  // ⌘/Ctrl+Enter waits for the end of the turn, so it does not interrupt what is running.
  expect(midTurnDelivery({ key: 'Enter', shiftKey: false, isComposing: false, metaKey: true, ctrlKey: false })).toBe(
    'followUp',
  )
  expect(midTurnDelivery({ key: 'Enter', shiftKey: false, isComposing: false, metaKey: false, ctrlKey: true })).toBe(
    'followUp',
  )
})
