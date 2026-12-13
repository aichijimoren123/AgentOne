import { useEffect, useRef, useState } from 'react'

/** Under this much overlap it is the browser's chrome, not a keyboard. */
const KEYBOARD_FLOOR = 80

/**
 * How far the on-screen keyboard covers the layout viewport, in px, while `active`. Phone composers
 * lift by this much so they sit above the keyboard. Under 80px is browser chrome, not a keyboard.
 */
export function useKeyboardInset(active: boolean) {
  const [inset, setInset] = useState(0)
  useEffect(() => {
    if (!active) return
    const viewport = window.visualViewport
    if (!viewport) return
    const update = () => {
      const overlap = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop)
      setInset(overlap > KEYBOARD_FLOOR ? Math.round(overlap) : 0)
    }
    const frame = requestAnimationFrame(update)
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [active])
  return active ? inset : 0
}

/**
 * Whether the keyboard is up, by the height it took from the viewport. Deliberately blind to
 * `visualViewport.offsetTop`: iOS scrolls the visual viewport while the keyboard is up, and the lift needs that
 * correction, but the keyboard has not gone away when the page scrolls.
 */
function keyboardShowing() {
  const viewport = window.visualViewport
  return viewport ? window.innerHeight - viewport.height > KEYBOARD_FLOOR : false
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
      if (keyboardShowing()) {
        up = true
        return
      }
      if (!up) return
      up = false
      callback.current()
    }
    const frame = requestAnimationFrame(update)
    viewport.addEventListener('resize', update)
    viewport.addEventListener('scroll', update)
    return () => {
      cancelAnimationFrame(frame)
      viewport.removeEventListener('resize', update)
      viewport.removeEventListener('scroll', update)
    }
  }, [active])
}
