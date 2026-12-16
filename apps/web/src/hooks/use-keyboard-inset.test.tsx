import { afterEach, describe, expect, mock, test } from 'bun:test'
import { act, cleanup, render } from '@testing-library/react'
import {
  computeKeyboardInset,
  keyboardIsUp,
  smallViewportHeight,
  stableInset,
  useKeyboardDismissed,
  SMALL_VIEWPORT_PROBE_ATTR,
} from './use-keyboard-inset'

afterEach(() => {
  for (const node of document.querySelectorAll(`[${SMALL_VIEWPORT_PROBE_ATTR}]`)) node.remove()
})

describe('computeKeyboardInset', () => {
  test('Safari keeps the layout viewport and only the visual one shrinks: the overlap lifts the card', () => {
    // Screenshot 2: keyboard up, page at rest, 772 - 411.
    expect(computeKeyboardInset({ innerHeight: 772, height: 411, offsetTop: 0 }, 772)).toBe(361)
  })

  test('the keyboard gone is no lift', () => {
    expect(computeKeyboardInset({ innerHeight: 772, height: 772, offsetTop: 0 }, 772)).toBe(0)
  })

  test('iOS 27.2 shrinks the layout viewport too: only the layout viewport against the visual one is left', () => {
    // Screenshot 1: innerHeight 470, vv.height 411, vv.offsetTop 302. The old formula gave -243, floored to 0,
    // which put the card under the keyboard's accessory bar (59px tall).
    const ios27 = { innerHeight: 470, height: 411, offsetTop: 302 }
    expect(computeKeyboardInset(ios27, 772)).toBe(59)
    // The small viewport (100svh) is what tells the two apart: it did not follow the keyboard, so the layout
    // viewport shrinking by more than half the floor is the keyboard.
    expect(computeKeyboardInset(ios27, 470)).toBe(0)
  })

  test('Android shrinks the layout viewport with the keyboard: the same span, still the overlap', () => {
    expect(computeKeyboardInset({ innerHeight: 411, height: 411, offsetTop: 0 }, 411)).toBe(0)
    expect(computeKeyboardInset({ innerHeight: 411, height: 411, offsetTop: 0 }, 772)).toBe(0)
  })

  test('browser chrome alone is not a keyboard', () => {
    expect(computeKeyboardInset({ innerHeight: 772, height: 720, offsetTop: 0 }, 772)).toBe(0)
  })

  test('when the layout viewport did not shrink, offsetTop still subtracts from the overlap', () => {
    // Regression: layoutFollows had an inverted sign (innerHeight - small <= 80), which treated an unshrunk
    // layout viewport (innerHeight === small) as shrunk, ignored offsetTop, and jumped by offsetTop when the
    // URL bar collapsed past small + 80.
    expect(computeKeyboardInset({ innerHeight: 772, height: 411, offsetTop: 200 }, 772)).toBe(161)
    expect(computeKeyboardInset({ innerHeight: 852, height: 411, offsetTop: 200 }, 772)).toBe(241)
    expect(computeKeyboardInset({ innerHeight: 853, height: 411, offsetTop: 200 }, 772)).toBe(242)
  })

  test('when the layout viewport shrank with the keyboard, offsetTop drift never moves the lift', () => {
    expect(computeKeyboardInset({ innerHeight: 470, height: 411, offsetTop: 260 }, 772)).toBe(59)
    expect(computeKeyboardInset({ innerHeight: 470, height: 411, offsetTop: 302 }, 772)).toBe(59)
    expect(computeKeyboardInset({ innerHeight: 470, height: 411, offsetTop: 340 }, 772)).toBe(59)
  })
})

describe('keyboardIsUp', () => {
  test('it reads the small viewport, not innerHeight, which the keyboard shrinks on iOS 27.2', () => {
    // Screenshot 1: innerHeight - vv.height is 59, under the floor, so the old test said the keyboard was gone
    // and blurred the message it was typing in.
    expect(keyboardIsUp({ innerHeight: 772, height: 411, offsetTop: 302 }, 772)).toBe(true)
    expect(keyboardIsUp({ innerHeight: 772, height: 772, offsetTop: 0 }, 772)).toBe(false)
    expect(keyboardIsUp({ innerHeight: 772, height: 720, offsetTop: 0 }, 772)).toBe(false)
  })
})

describe('stableInset', () => {
  test('a move under four pixels keeps the last value, so cursor scrolling does not slide the card', () => {
    // Screenshot 1's log: offsetTop walked 301.7, 300.7, 299.7, 299 while innerHeight and vv.height held still.
    expect(stableInset(0, 361)).toBe(361)
    expect(stableInset(361, 362)).toBe(361)
    expect(stableInset(361, 364)).toBe(361)
    expect(stableInset(361, 365)).toBe(365)
    expect(stableInset(361, 0)).toBe(0)
  })
})

describe('smallViewportHeight', () => {
  test('a 100svh probe measures the small viewport the keyboard does not shrink', () => {
    const probeHeight = 90
    const descriptor = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight')
    Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
      configurable: true,
      get(this: HTMLElement) {
        return this.getAttribute(SMALL_VIEWPORT_PROBE_ATTR) === '' ? probeHeight : (descriptor?.get?.call(this) ?? 0)
      },
    })
    try {
      expect(smallViewportHeight()).toBe(90)
      document.querySelector(`[${SMALL_VIEWPORT_PROBE_ATTR}]`)!.remove()
      expect(smallViewportHeight()).toBe(90)
      expect(document.querySelectorAll(`[${SMALL_VIEWPORT_PROBE_ATTR}]`)).toHaveLength(1)
      // Without layout (a test DOM) the probe measures nothing: the layout viewport stands in.
      Object.defineProperty(HTMLElement.prototype, 'offsetHeight', { configurable: true, get: () => 0 })
      expect(smallViewportHeight()).toBe(window.innerHeight)
    } finally {
      if (descriptor) Object.defineProperty(HTMLElement.prototype, 'offsetHeight', descriptor)
    }
  })
})

describe('useKeyboardDismissed', () => {
  test('a shrunk layout viewport is an open keyboard, not a dismissal', async () => {
    const viewport = Object.assign(new EventTarget(), { height: 772, offsetTop: 0, scale: 1 })
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: viewport })
    const innerHeight = Object.getOwnPropertyDescriptor(window, 'innerHeight')
    const onDismiss = mock(() => {})
    function Watch() {
      useKeyboardDismissed(true, onDismiss)
      return null
    }
    const { unmount } = render(<Watch />)
    try {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      // The keyboard comes up the way screenshot 1 showed: the layout viewport shrinks with it, 59px apart.
      await act(async () => {
        Object.defineProperty(window, 'innerHeight', { configurable: true, value: 470 })
        viewport.height = 411
        viewport.offsetTop = 302
        viewport.dispatchEvent(new Event('resize'))
        await new Promise((resolve) => setTimeout(resolve, 20))
      })
      expect(onDismiss).not.toHaveBeenCalled()
    } finally {
      unmount()
      cleanup()
      Reflect.deleteProperty(window, 'visualViewport')
      if (innerHeight) Object.defineProperty(window, 'innerHeight', innerHeight)
    }
  })
})
