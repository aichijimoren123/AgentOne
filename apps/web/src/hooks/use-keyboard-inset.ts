import { useEffect, useRef, useState } from 'react'

/** Under this much overlap it is the browser's chrome, not a keyboard. */
const KEYBOARD_FLOOR = 80
/** An inset that moved less than this is the page scrolling under the keyboard, not the keyboard moving. */
const SETTLE_PX = 4
/** The hidden 100svh probe: the small viewport, which a keyboard does not shrink. */
export const SMALL_VIEWPORT_PROBE_ATTR = 'data-small-viewport'

/** The part of `visualViewport` the keyboard is read from. Plain numbers, so the rules can be tested. */
export type ViewportSpan = {
  /** `window.innerHeight`: the layout viewport. iOS 27.2 shrinks it with the keyboard, Android always did. */
  innerHeight: number
  /** `visualViewport.height`: what the keyboard and the browser chrome leave visible. */
  height: number
  /** `visualViewport.offsetTop`: how far the page is scrolled inside the layout viewport. */
  offsetTop: number
}

/**
 * The small viewport (100svh) as a number, from a hidden probe. A keyboard does not shrink it. Without layout
 * (a test DOM without styles) the probe measures 0; the layout viewport is the fallback, which reads the same in
 * the state iOS 27.2 puts Safari in and only misses the page's own scroll.
 */
export function smallViewportHeight(): number {
  let probe = document.querySelector<HTMLElement>(`[${SMALL_VIEWPORT_PROBE_ATTR}]`)
  if (!probe) {
    probe = document.createElement('div')
    probe.setAttribute(SMALL_VIEWPORT_PROBE_ATTR, '')
    probe.style.cssText = 'position:fixed;top:0;left:0;width:0;height:100svh;visibility:hidden;pointer-events:none'
    document.body.appendChild(probe)
  }
  return probe.offsetHeight || window.innerHeight
}

/**
 * How far the keyboard covers the screen, in px, so a phone composer can lift by it. Never negative.
 *
 * Two states, told apart by the small viewport: a surface above it has no keyboard on it.
 * - **The layout viewport still fills the screen** (Safari keeps `innerHeight`, only the visual viewport
 *   shrinks): the keyboard is the overlap at the bottom, `innerHeight - (offsetTop + height)`. `offsetTop` is
 *   left out of the keyboard's own height: iOS scrolls the page under an open keyboard without the keyboard
 *   growing.
 * - **The layout viewport shrank with the keyboard** (iOS 27.2 does, Android always has): `innerHeight` already
 *   ends at the keyboard, and `offsetTop` is meaningless there — iOS 27.2 reports the page's scroll position in
 *   it while `innerHeight` is already at the keyboard, which made the sum negative and the composer sat under
 *   the keyboard's accessory bar. The keyboard is what the layout viewport leaves uncovered: `innerHeight - height`.
 */
export function computeKeyboardInset(span: ViewportSpan, small: number): number {
  const layoutShrank = small - span.innerHeight > KEYBOARD_FLOOR / 2
  // The keyboard's footprint, read the one way that holds in both states: the small viewport against the visible
  // one. Under the floor it is browser chrome, not a keyboard — unless the layout viewport already shrank with
  // it, which is a keyboard with only its accessory bar in view (iOS 27.2).
  const opened = small - span.height > KEYBOARD_FLOOR || layoutShrank
  if (!opened) return 0
  const overlap = layoutShrank ? span.innerHeight - span.height : span.innerHeight - span.offsetTop - span.height
  return Math.max(0, Math.round(overlap))
}

/**
 * Whether the keyboard is up. `innerHeight` must not be the measure: iOS 27.2 shrinks it with the keyboard, so
 * `innerHeight - height` reported 59px there and `useKeyboardDismissed` took an open keyboard for a closed one,
 * blurring the field it was typing in.
 */
export function keyboardIsUp(span: ViewportSpan, small: number): boolean {
  return small - span.height > KEYBOARD_FLOOR
}

/** Holds an inset within `SETTLE_PX`, so a page scrolling under the keyboard does not slide the card. */
export function stableInset(previous: number, next: number): number {
  return Math.abs(next - previous) < SETTLE_PX ? previous : next
}

function readSpan(): ViewportSpan {
  const viewport = window.visualViewport
  return {
    innerHeight: window.innerHeight,
    height: viewport?.height ?? window.innerHeight,
    offsetTop: viewport?.offsetTop ?? 0,
  }
}

/**
 * How far the on-screen keyboard covers the layout viewport, in px, while `active`. Phone composers lift by this
 * much so they sit above the keyboard (see `computeKeyboardInset` for the two states).
 */
export function useKeyboardInset(active: boolean) {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    if (!active) return
    const viewport = window.visualViewport
    if (!viewport) return
    let last = 0
    let frame = 0
    const update = () => {
      frame = 0
      const next = computeKeyboardInset(readSpan(), smallViewportHeight())
      last = stableInset(last, next)
      setInset(last)
    }
    const schedule = () => {
      if (frame) return
      frame = requestAnimationFrame(update)
    }
    schedule()
    viewport.addEventListener('resize', schedule)
    viewport.addEventListener('scroll', schedule)
    window.addEventListener('resize', schedule)
    return () => {
      if (frame) cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', schedule)
      viewport.removeEventListener('scroll', schedule)
      window.removeEventListener('resize', schedule)
    }
  }, [active])
  return active ? inset : 0
}

/**
 * Calls `onDismiss` when a keyboard that was up goes away while `active`. iOS puts the keyboard away without
 * blurring the field it was typing in (its own dismiss key, or dragging the keyboard down), so the message keeps
 * focus: on the phone the next tap only leaves the field, which is why Back had to be tapped twice. The caller
 * lets focus go instead.
 */
export function useKeyboardDismissed(active: boolean, onDismiss: () => void) {
  // Read through a ref, so a new callback on every render does not restart the watch.
  const callback = useRef(onDismiss)
  useEffect(() => {
    callback.current = onDismiss
  }, [onDismiss])
  useEffect(() => {
    if (!active) return
    const viewport = window.visualViewport
    if (!viewport) return
    let up = false
    const update = () => {
      if (keyboardIsUp(readSpan(), smallViewportHeight())) {
        up = true
        return
      }
      if (!up) return
      up = false
      callback.current()
    }
    const frame = requestAnimationFrame(update)
    viewport.addEventListener('resize', update)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', update)
    }
  }, [active])
}
