import { useRef, type TouchEvent } from 'react'

/** A finger that moved further than this was scrolling the message, not tapping it. */
const TAP_SLOP_PX = 10
/** Held longer than this it is a long press: iOS shows its loupe and the Paste menu, which stay its own. */
const LONG_PRESS_MS = 450

/**
 * Touch handlers for a phone message field that is already open (a draft, a new chat, Side Chat). A tap there would
 * be Safari's own focus, which scrolls the whole document to bring the field over the keyboard, `overflow: hidden`
 * or not: the page jumped by the keyboard's height and settled 98px up, its top bar off screen and a gap under the
 * card (iOS 27.3). The composer already rises with the keyboard, so the tap focuses with `preventScroll` instead.
 * The first tap leaves the caret where it was; once the field has focus, every tap is the browser's again.
 */
export function useStillFocus() {
  const press = useRef<{ x: number; y: number; at: number } | null>(null)
  return {
    onTouchStart(event: TouchEvent<HTMLTextAreaElement | HTMLInputElement>) {
      const touch = event.touches[0]
      const tapping = event.touches.length === 1 && touch && document.activeElement !== event.currentTarget
      press.current = tapping ? { x: touch.clientX, y: touch.clientY, at: performance.now() } : null
    },
    onTouchEnd(event: TouchEvent<HTMLTextAreaElement | HTMLInputElement>) {
      const start = press.current
      const touch = event.changedTouches[0]
      press.current = null
      if (!start || !touch || performance.now() - start.at > LONG_PRESS_MS) return
      if (Math.hypot(touch.clientX - start.x, touch.clientY - start.y) > TAP_SLOP_PX) return
      // Without this the click that follows focuses the field again, the scrolling way.
      event.preventDefault()
      event.currentTarget.focus({ preventScroll: true })
    },
    onTouchCancel() {
      press.current = null
    },
  }
}
