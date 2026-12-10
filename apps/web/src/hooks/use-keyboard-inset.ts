import { useEffect, useState } from 'react'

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
      setInset(overlap > 80 ? Math.round(overlap) : 0)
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
