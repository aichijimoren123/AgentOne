import { useLayoutEffect, useRef, type RefObject } from 'react'
import { prefersReducedMotion } from './use-reduced-motion'

/** Same curve as `--ease-continuity`. Fast out, slow settle. */
const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'
const DEFAULT_SELECTOR = '[data-active="true"], [aria-selected="true"], [aria-current="page"]'

export type SlidingAxis = 'horizontal' | 'vertical'

type Rect = { left: number; top: number; width: number; height: number }
type Mode = 'snap' | 'slide' | 'fade'

/**
 * One shared pill for a tab bar or segmented control. It measures the active item with `offset*`
 * (so a horizontal scroller's `scrollLeft` does not shift it) and moves with transform only.
 * Resize, tab add/remove, and the 768px axis switch snap. A selection change slides, stretching
 * on the travel axis and squashing the cross axis by about 15% at mid-flight. Reduced motion
 * fades, with no translation or scale.
 */
export function useSlidingIndicator<T extends HTMLElement>({
  containerRef,
  activeKey,
  layoutKey = '',
  axis = 'horizontal',
  selector = DEFAULT_SELECTOR,
}: {
  containerRef: RefObject<T | null>
  /** Selection identity. Changing it slides the pill; the first value just places it. */
  activeKey: string | null
  /** Tab add/remove or a filtered list. Snaps, because those are layout, not a selection move. */
  layoutKey?: string | number
  axis?: SlidingAxis
  selector?: string
}) {
  const indicatorRef = useRef<HTMLDivElement>(null)
  const placed = useRef(false)
  const lastTarget = useRef<Rect | null>(null)
  const previous = useRef({ activeKey, layoutKey, axis, ready: false })

  useLayoutEffect(() => {
    const container = containerRef.current
    const indicator = indicatorRef.current
    if (!container || !indicator) return

    const sync = (mode: Mode) => {
      const active = container.querySelector<HTMLElement>(selector)
      const target =
        active && active.offsetWidth >= 1 && active.offsetHeight >= 1 ? offsetRect(active, container) : null
      if (!target) {
        if (placed.current) hideIndicator(indicator)
        placed.current = false
        lastTarget.current = null
        return
      }
      // A resize notification for an unchanged target must not cancel a slide that is already running.
      if (mode === 'snap' && lastTarget.current && rectsMatch(lastTarget.current, target)) return

      const canMove = placed.current && indicator.getBoundingClientRect().width > 0
      const from = canMove ? visualRect(indicator, container) : target
      for (const animation of indicator.getAnimations()) animation.cancel()
      place(indicator, target, axis)
      lastTarget.current = target
      placed.current = true

      if (mode === 'slide' && canMove && moved(from, target, axis) && !prefersReducedMotion()) {
        slide(indicator, from, target, axis)
        return
      }
      indicator.style.transform = 'none'
      if (mode === 'fade') {
        fadeIn(indicator)
        return
      }
      indicator.style.opacity = '1'
    }

    const prev = previous.current
    const first = !prev.ready
    const activeChanged = prev.activeKey !== activeKey
    const structureChanged = prev.layoutKey !== layoutKey || prev.axis !== axis
    previous.current = { activeKey, layoutKey, axis, ready: true }

    let mode: Mode = 'snap'
    if (!first && activeChanged && !structureChanged) mode = prefersReducedMotion() ? 'fade' : 'slide'
    sync(mode)

    const observer = new ResizeObserver(() => sync('snap'))
    observer.observe(container)
    for (const child of container.children) {
      if (child !== indicator) observer.observe(child)
    }
    return () => observer.disconnect()
  }, [activeKey, axis, containerRef, layoutKey, selector])

  return indicatorRef
}

/**
 * Panel content that exists only after a tab change. Enters from the new tab's side (±12px) and fades.
 * A second click before it settles continues from the current frame. Reduced motion fades in place.
 */
export function playContentEnter(element: HTMLElement | null, direction: 1 | -1) {
  if (!element) return
  const reduced = prefersReducedMotion()
  const existing = element.getAnimations()
  let fromOpacity = 0
  let fromX = reduced ? 0 : direction * 12
  if (existing.some((animation) => animation.playState === 'running')) {
    const style = getComputedStyle(element)
    const opacity = Number(style.opacity)
    if (Number.isFinite(opacity)) fromOpacity = opacity
    if (!reduced) fromX = new DOMMatrix(style.transform).m41
  }
  for (const animation of existing) animation.cancel()
  const duration = reduced ? 150 : window.matchMedia('(max-width: 767px)').matches ? 320 : 240
  const animation = element.animate(
    [
      { opacity: fromOpacity, transform: reduced ? 'none' : `translate3d(${fromX}px, 0, 0)` },
      { opacity: 1, transform: 'none' },
    ],
    { duration, easing: reduced ? 'ease' : EASE, fill: 'both' },
  )
  animation.onfinish = () => animation.cancel()
}

function place(indicator: HTMLElement, target: Rect, axis: SlidingAxis) {
  indicator.style.left = `${target.left}px`
  indicator.style.top = `${target.top}px`
  indicator.style.width = `${target.width}px`
  indicator.style.height = `${target.height}px`
  indicator.style.transformOrigin = axis === 'horizontal' ? 'left center' : 'center top'
  indicator.style.opacity = '1'
}

function slide(indicator: HTMLElement, from: Rect, target: Rect, axis: SlidingAxis) {
  const duration = window.matchMedia('(max-width: 767px)').matches ? 400 : 270
  const animation = indicator.animate(
    [
      { transform: transformBetween(from, target, axis) },
      { transform: transformBetween(midRect(from, target, axis), target, axis), offset: 0.5 },
      { transform: 'translate3d(0px, 0px, 0) scale(1, 1)', offset: 1 },
    ],
    { duration, easing: EASE, fill: 'both' },
  )
  animation.onfinish = () => animation.cancel()
}

function fadeIn(indicator: HTMLElement) {
  const animation = indicator.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: 150,
    easing: 'ease',
    fill: 'backwards',
  })
  animation.onfinish = () => animation.cancel()
}

function hideIndicator(indicator: HTMLElement) {
  for (const animation of indicator.getAnimations()) animation.cancel()
  indicator.style.transform = 'none'
  const fade = indicator.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 150, easing: 'ease', fill: 'both' })
  fade.onfinish = () => {
    fade.cancel()
    indicator.style.opacity = '0'
  }
}

/** Leading edge covers most of the trip first; the trailing edge follows, so the pill stretches, then settles. */
function midRect(from: Rect, to: Rect, axis: SlidingAxis): Rect {
  if (axis === 'horizontal') {
    const span = edgeSpan(from.left, from.left + from.width, to.left, to.left + to.width)
    const centerY = (from.top + from.height / 2 + (to.top + to.height / 2)) / 2
    const height = ((from.height + to.height) / 2) * 0.85
    return { left: span.start, width: span.size, top: centerY - height / 2, height }
  }
  const span = edgeSpan(from.top, from.top + from.height, to.top, to.top + to.height)
  const centerX = (from.left + from.width / 2 + (to.left + to.width / 2)) / 2
  const width = ((from.width + to.width) / 2) * 0.85
  return { left: centerX - width / 2, width, top: span.start, height: span.size }
}

function edgeSpan(fromStart: number, fromEnd: number, toStart: number, toEnd: number) {
  const movingForward = toStart + (toEnd - toStart) / 2 >= fromStart + (fromEnd - fromStart) / 2
  const lead = 0.75
  const trail = 0.25
  let start: number
  let end: number
  if (movingForward) {
    end = fromEnd + (toEnd - fromEnd) * lead
    start = fromStart + (toStart - fromStart) * trail
  } else {
    start = fromStart + (toStart - fromStart) * lead
    end = fromEnd + (toEnd - fromEnd) * trail
  }
  if (end < start) {
    const swap = start
    start = end
    end = swap
  }
  const fromSize = fromEnd - fromStart
  const toSize = toEnd - toStart
  const travel = Math.abs(toStart - fromStart)
  const cap = Math.max(fromSize, toSize) + Math.min(40, travel * 0.45)
  let size = end - start
  if (size > cap) {
    if (movingForward) start = end - cap
    else end = start + cap
    size = cap
  }
  const floor = Math.max(fromSize, toSize)
  if (size < floor) {
    start -= (floor - size) / 2
    size = floor
  }
  return { start, size }
}

function transformBetween(visual: Rect, layout: Rect, axis: SlidingAxis) {
  const scaleX = safeScale(visual.width, layout.width)
  const scaleY = safeScale(visual.height, layout.height)
  if (axis === 'horizontal') {
    const tx = visual.left - layout.left
    const ty = visual.top + visual.height / 2 - (layout.top + layout.height / 2)
    return `translate3d(${num(tx)}px, ${num(ty)}px, 0) scale(${num(scaleX)}, ${num(scaleY)})`
  }
  const tx = visual.left + visual.width / 2 - (layout.left + layout.width / 2)
  const ty = visual.top - layout.top
  return `translate3d(${num(tx)}px, ${num(ty)}px, 0) scale(${num(scaleX)}, ${num(scaleY)})`
}

function offsetRect(element: HTMLElement, container: HTMLElement): Rect | null {
  let left = 0
  let top = 0
  let node: HTMLElement | null = element
  while (node && node !== container) {
    left += node.offsetLeft
    top += node.offsetTop
    const next: Element | null = node.offsetParent
    node = next instanceof HTMLElement ? next : null
  }
  if (node !== container) return visualRect(element, container)
  return { left, top, width: element.offsetWidth, height: element.offsetHeight }
}

function visualRect(element: HTMLElement, container: HTMLElement): Rect {
  const box = element.getBoundingClientRect()
  const parent = container.getBoundingClientRect()
  return {
    left: box.left - parent.left - container.clientLeft + container.scrollLeft,
    top: box.top - parent.top - container.clientTop + container.scrollTop,
    width: box.width,
    height: box.height,
  }
}

function moved(from: Rect, to: Rect, axis: SlidingAxis) {
  if (axis === 'horizontal') return Math.abs(from.left - to.left) >= 1 || Math.abs(from.width - to.width) >= 1
  return Math.abs(from.top - to.top) >= 1 || Math.abs(from.height - to.height) >= 1
}

function rectsMatch(a: Rect, b: Rect) {
  return (
    Math.abs(a.left - b.left) < 0.5 &&
    Math.abs(a.top - b.top) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 &&
    Math.abs(a.height - b.height) < 0.5
  )
}

function safeScale(part: number, whole: number) {
  if (!(whole > 0) || !Number.isFinite(part)) return 1
  const value = part / whole
  return Number.isFinite(value) && value > 0 ? value : 1
}

function num(value: number) {
  return Math.round(value * 1000) / 1000
}
