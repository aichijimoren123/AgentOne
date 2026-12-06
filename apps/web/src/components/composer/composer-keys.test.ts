import { expect, test } from 'bun:test'
import { enterSends } from './composer-keys'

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
