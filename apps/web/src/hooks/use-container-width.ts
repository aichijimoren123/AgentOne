import { useEffect, useState } from 'react'

/**
 * An element's content width in pixels, kept current as it is resized (by a drag handle, say), plus
 * the ref to put on it. Starts at 0 until the element has been measured.
 */
export function useContainerWidth<T extends HTMLElement>() {
  const [element, setElement] = useState<T | null>(null)
  const [width, setWidth] = useState(0)

  useEffect(() => {
    if (!element) return
    const observer = new ResizeObserver(([entry]) => setWidth(Math.round(entry!.contentRect.width)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [element])

  return [width, setElement] as const
}
