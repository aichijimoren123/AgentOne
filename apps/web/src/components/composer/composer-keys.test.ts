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

const mod = { key: 'Enter', shiftKey: false, isComposing: false, metaKey: true, ctrlKey: false }
const plain = { ...mod, metaKey: false }

test('with ⌘/Ctrl+Enter as the send key, plain Enter adds a line', () => {
  expect(enterSends(plain, false, 'mod-enter')).toBe(false)
  expect(enterSends(mod, false, 'mod-enter')).toBe(true)
  expect(enterSends({ ...mod, metaKey: false, ctrlKey: true }, false, 'mod-enter')).toBe(true)
  // A soft keyboard's Return never sends, whatever the setting.
  expect(enterSends(mod, true, 'mod-enter')).toBe(false)
})

test('Send Immediately swaps what Enter and ⌘/Ctrl+Enter do mid-turn', () => {
  expect(midTurnDelivery(plain, 'steer')).toBe('steer')
  expect(midTurnDelivery(mod, 'steer')).toBe('followUp')
})

test('with ⌘/Ctrl+Enter as the send key, the modifier always means the usual delivery', () => {
  expect(midTurnDelivery(mod, 'queue', 'mod-enter')).toBe('followUp')
  expect(midTurnDelivery(mod, 'steer', 'mod-enter')).toBe('steer')
})
