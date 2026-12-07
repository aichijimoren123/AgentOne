import { useLayoutEffect, useRef } from 'react'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'

const EASE = 'cubic-bezier(0.32, 0.72, 0, 1)'

/**
 * One highlight block that slides to the pointed-at row. It does not take clicks: the rows stay
 * where they are, so a fast pass or a key repeat never misses.
 */
export function HighlightFollower({ selector }: { selector: string }) {
  const ref = useRef<HTMLDivElement>(null)

  useLayoutEffect(() => {
    const marker = ref.current
    const popup = marker?.parentElement
    if (!marker || !popup) return
    let frame = 0
    let running: Animation | null = null

    const move = (item: HTMLElement, animate: boolean) => {
      const top = item.offsetTop
      const left = item.offsetLeft
      const prev = Number(marker.dataset.y ?? top)
      marker.style.width = `${item.offsetWidth}px`
      marker.style.height = `${item.offsetHeight}px`
      marker.style.left = `${left}px`
      marker.style.opacity = '1'
      marker.dataset.y = String(top)
      marker.dataset.variant = item.dataset.variant === 'destructive' ? 'destructive' : 'neutral'
      running?.cancel()
      const delta = prev - top
      if (!animate || prefersReducedMotion() || Math.abs(delta) < 1) {
        marker.style.transform = `translateY(${top}px)`
        return
      }
      const animation = marker.animate(
        [{ transform: `translateY(${prev}px)` }, { transform: `translateY(${top}px)` }],
        { duration: 120, easing: EASE, fill: 'both' },
      )
      running = animation
      animation.onfinish = () => {
        marker.style.transform = `translateY(${top}px)`
        animation.cancel()
        if (running === animation) running = null
      }
    }

    const highlighted = () => popup.querySelector<HTMLElement>(selector)

    const place = (animate: boolean) => {
      const item = highlighted()
      if (!item) {
        marker.style.opacity = '0'
        return
      }
      move(item, animate)
    }

    const onPointer = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const row = target.closest<HTMLElement>(selector)
      if (!row || !popup.contains(row)) return
      move(row, true)
    }

    place(false)
    const observer = new MutationObserver(() => {
      cancelAnimationFrame(frame)
      frame = requestAnimationFrame(() => place(true))
    })
    // Rows added or removed above the highlighted one (a group heading appearing once a list loads)
    // move it without changing which row is highlighted, so watch the children too.
    observer.observe(popup, {
      attributes: true,
      childList: true,
      subtree: true,
      attributeFilter: ['data-highlighted', 'aria-selected', 'aria-expanded'],
    })
    const onFocus = () => place(true)
    popup.addEventListener('pointermove', onPointer)
    popup.addEventListener('focusin', onFocus)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      popup.removeEventListener('pointermove', onPointer)
      popup.removeEventListener('focusin', onFocus)
      running?.cancel()
    }
  }, [selector])

  return (
    <div
      ref={ref}
      aria-hidden
      data-variant="neutral"
      className="pointer-events-none absolute top-0 z-0 rounded-(--radius-popover-item) bg-accent opacity-0 data-[variant=destructive]:bg-destructive/10"
    />
  )
}
