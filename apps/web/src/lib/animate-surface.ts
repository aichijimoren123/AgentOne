import { prefersReducedMotion } from '@/hooks/use-reduced-motion'

/** The curves of `--ease-enter`, `--ease-bounce-soft`, and `--ease-leave` in index.css, for the Web Animations API. */
export const EASE_ENTER = 'cubic-bezier(0.22, 1, 0.36, 1)'
export const EASE_BOUNCE_SOFT = 'cubic-bezier(0.2, 1.25, 0.35, 1)'
const EASE_LEAVE = 'cubic-bezier(0.4, 0, 1, 1)'
const LEAVE_MS = 150
const REDUCED_MS = 150

type SurfaceMotion = {
  open: boolean
  /** The transform it opens from. */
  from: string
  /** The transform it closes to: a smaller change than `from`, since closing is shorter. */
  to: string
  duration: number
  /** Shorter than `duration`, so the surface is fully shown before it settles. */
  opacityDuration: number
  easing: string
  /** Runs when a close has finished; not when it is interrupted. */
  onClosed: () => void
}

const running = new WeakMap<HTMLElement, Animation[]>()

/**
 * Opens or closes a surface the app mounts itself (the slash menu, the model picker's side panel), the way
 * `.popup-motion` does for Base UI popups. A call during the last one's motion carries on from the frame on screen.
 */
export function animateSurface(node: HTMLElement, motion: SurfaceMotion) {
  const { open, onClosed } = motion
  const reduced = prefersReducedMotion()
  const previous = running.get(node)
  let opacity = open ? '0' : '1'
  let transform = open ? motion.from : 'none'
  if (previous) {
    const style = getComputedStyle(node)
    opacity = style.opacity
    transform = style.transform
    for (const animation of previous) animation.cancel()
  }

  const duration = reduced ? REDUCED_MS : open ? motion.duration : LEAVE_MS
  const easing = reduced ? 'ease' : open ? motion.easing : EASE_LEAVE
  const fade = node.animate([{ opacity }, { opacity: open ? 1 : 0 }], {
    duration: reduced ? REDUCED_MS : open ? motion.opacityDuration : LEAVE_MS,
    easing: reduced || open ? 'ease' : EASE_LEAVE,
    fill: 'both',
  })
  const move = node.animate(
    reduced
      ? [{ transform: 'none' }, { transform: 'none' }]
      : [{ transform }, { transform: open ? 'none' : motion.to }],
    { duration, easing, fill: 'both' },
  )
  const animations = [fade, move]
  running.set(node, animations)
  // The move is never the shorter one, so both are over when it ends.
  move.onfinish = () => {
    if (running.get(node) !== animations) return
    running.delete(node)
    if (!open) {
      onClosed()
      return
    }
    for (const animation of animations) animation.cancel()
  }
}
