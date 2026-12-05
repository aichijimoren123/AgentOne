import { useLayoutEffect, useRef, type RefObject } from 'react'
import { prefersReducedMotion } from './use-reduced-motion'

const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
const DURATION = 220

/**
 * The block's height changes in one layout pass. What follows it slides with translateY, and the
 * block itself is clipped, so nothing animates `height` per frame. New children fade in after the
 * move is about halfway. Reduced motion only fades.
 */
export function animateHeightChange(node: HTMLElement, previous: number, height: number) {
  const delta = Math.abs(height - previous)
  if (delta < 1) return
  const grew = height > previous
  const reduced = prefersReducedMotion()
  if (reduced) {
    const fade = node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease', fill: 'both' })
    fade.onfinish = () => fade.cancel()
    return
  }
  if (previous === 0 || height === 0) {
    const clip = node.animate(
      grew
        ? [{ clipPath: 'inset(0 0 100% 0)' }, { clipPath: 'inset(0 0 0 0)' }]
        : [{ clipPath: 'inset(0 0 0 0)' }, { clipPath: 'inset(0 0 100% 0)' }],
      { duration: DURATION, easing: EASE, fill: 'both' },
    )
    clip.onfinish = () => clip.cancel()
  }
  const from = grew ? -delta : delta
  let sibling = node.nextElementSibling
  let count = 0
  while (sibling instanceof HTMLElement && count < 12) {
    const current = new DOMMatrix(getComputedStyle(sibling).transform).m42
    for (const animation of sibling.getAnimations()) animation.cancel()
    const animation = sibling.animate(
      [{ transform: `translateY(${from + current}px)` }, { transform: 'translateY(0)' }],
      { duration: DURATION, easing: EASE, fill: 'both' },
    )
    animation.onfinish = () => animation.cancel()
    sibling = sibling.nextElementSibling
    count += 1
  }
  if (grew && previous === 0) {
    const kids = [...node.querySelectorAll<HTMLElement>(':scope > *')].slice(0, 8)
    kids.forEach((child, index) => {
      const animation = child.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: 140,
        delay: Math.round(DURATION * 0.5) + index * 25,
        easing: 'ease-out',
        fill: 'backwards',
      })
      animation.onfinish = () => animation.cancel()
    })
  }
}

export function useExpandFlip<T extends HTMLElement = HTMLDivElement>(open: boolean): RefObject<T | null> {
  const ref = useRef<T>(null)
  const lastHeight = useRef(0)
  const seen = useRef(false)

  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return
    const height = node.offsetHeight
    if (!seen.current) {
      seen.current = true
      lastHeight.current = height
      return
    }
    const previous = lastHeight.current
    lastHeight.current = height
    animateHeightChange(node, previous, height)
  }, [open])

  return ref
}
