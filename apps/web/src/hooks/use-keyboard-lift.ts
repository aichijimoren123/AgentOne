import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { prefersReducedMotion } from './use-reduced-motion'

/** A move smaller than this is the browser's chrome or a settling layout, not a keyboard. */
const LIFT_FLOOR = 24
const LIFT_MS = 300
/** A spring with no bounce, a little quicker than the card's own (`--ease-settle`), as keyboards are. */
const LIFT_RATE = 30
const STEPS = 15

/** What is left of a 1px offset after `ms`: 1 at the start, 0 at rest, never past it. */
export function springLeft(ms: number, rate = LIFT_RATE) {
  const t = (ms / 1000) * rate
  return (1 + t) * Math.exp(-t)
}

/** The way from `delta` px off to rest. Sampled, so it needs no `linear()`. */
export function liftFrames(delta: number): Keyframe[] {
  return Array.from({ length: STEPS + 1 }, (_, step) => ({
    translate: `0 ${step === STEPS ? 0 : Math.round(delta * springLeft((step / STEPS) * LIFT_MS) * 100) / 100}px`,
  }))
}

/** How far a lift in flight has an element from where it is laid out. */
export function liftOffset(element: Element) {
  const { translate } = getComputedStyle(element)
  return Number.parseFloat(translate?.split(' ')[1] ?? '') || 0
}

/**
 * Slides the phone composer with the keyboard instead of jumping. A page is never told where the keyboard is on its
 * way: the layout only learns where it ends (a shorter window, or `inset`), and takes the new place at once. This
 * draws the way there. It moves the nearest `data-keyboard-dock`, so what sits above the card comes along, and uses
 * `translate`, so the dock's own `transform` (ChatView) is left alone. A lift cut short goes on from where it was.
 */
export function useKeyboardLift(ref: RefObject<HTMLElement | null>, active: boolean, inset: number) {
  const rest = useRef<{ bottom: number; width: number } | null>(null)
  const lift = useRef<Animation | null>(null)
  const settle = useRef(() => {})

  useLayoutEffect(() => {
    settle.current = () => {
      const node = ref.current
      const dock = node?.closest<HTMLElement>('[data-keyboard-dock]') ?? node
      if (!active || !node || !dock || typeof dock.animate !== 'function') {
        rest.current = null
        return
      }
      const offset = liftOffset(dock)
      const next = { bottom: node.getBoundingClientRect().bottom - offset, width: window.innerWidth }
      const last = rest.current
      rest.current = next
      if (!last || last.width !== next.width || Math.abs(last.bottom - next.bottom) < LIFT_FLOOR) return
      lift.current?.cancel()
      lift.current = null
      if (prefersReducedMotion()) return
      const animation = dock.animate(liftFrames(last.bottom + offset - next.bottom), { duration: LIFT_MS })
      lift.current = animation
      animation.onfinish = () => {
        if (lift.current === animation) lift.current = null
      }
    }
  })

  // Safari: the lift is padding, set from `inset`.
  useLayoutEffect(() => settle.current(), [active, inset])

  // Android and iOS 27.2: the window itself is shorter. The layout is already the new one here, and not painted yet.
  useEffect(() => {
    if (!active) return
    const onResize = () => settle.current()
    window.addEventListener('resize', onResize)
    return () => {
      window.removeEventListener('resize', onResize)
      lift.current?.cancel()
      lift.current = null
    }
  }, [active])
}
