import { describe, expect, test } from 'bun:test'
import { shouldShow } from './sw-policy'

/**
 * A chat finishing while the user reads a different one is exactly what they need to hear about; the
 * chat they are looking at is not (docs/plan/lody-m1.md, L2).
 */

const front = (visible = true) => [{ focused: true, visibilityState: visible ? 'visible' : 'hidden' }]
const background = [{ focused: false, visibilityState: 'hidden' }]

describe('whether a notification appears', () => {
  test('nothing in front: always', () => {
    expect(shouldShow({ sessionId: 'a' }, background, null)).toBe(true)
    expect(shouldShow({ sessionId: 'a' }, [], undefined)).toBe(true)
  })

  test('the chat being read: no', () => {
    expect(shouldShow({ sessionId: 'a' }, front(), 'a')).toBe(false)
  })

  test('a different chat than the one being read: yes', () => {
    expect(shouldShow({ sessionId: 'b' }, front(), 'a')).toBe(true)
  })

  test('the page has not said which chat it shows: keep quiet, as before', () => {
    expect(shouldShow({ sessionId: 'a' }, front(), undefined)).toBe(false)
  })

  test('a window in front but not visible (another tab of the app) does not block', () => {
    expect(shouldShow({ sessionId: 'a' }, front(false), 'a')).toBe(true)
  })

  test('a test always shows, even from the settings page that asked for it', () => {
    expect(shouldShow({ tag: 'test' }, front(), 'settings')).toBe(true)
    expect(shouldShow({ kind: 'test', sessionId: 'a' }, front(), 'a')).toBe(true)
  })

  test('a notification about no chat does not interrupt someone in front', () => {
    expect(shouldShow({}, front(), null)).toBe(false)
  })
})

/**
 * The worker cannot import this module (it is served as a plain file), so `public/sw.js` carries its
 * own copy. These checks are what keep the copy honest.
 */
test('the worker keeps the same rule as the tested one', async () => {
  const source = await Bun.file(new URL('../../public/sw.js', import.meta.url)).text()
  const from = source.indexOf('function shouldShow')
  const body = source.slice(from, source.indexOf('self.addEventListener', from))
  // The three things the rule turns on: a test always shows, a window in front is a reason to stay
  // quiet, and only the chat being read stays quiet.
  expect(body).toContain("data.tag === 'test' || data.kind === 'test'")
  expect(body).toContain('client.focused && client.visibilityState ===')
  expect(body).toContain('return !seen.includes(data.sessionId)')
  expect(body).toContain('if (seen.length === 0) return false')
})
