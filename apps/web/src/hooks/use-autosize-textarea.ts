import { useLayoutEffect, type RefObject } from 'react'

function supportsFieldSizing() {
  return typeof CSS !== 'undefined' && typeof CSS.supports === 'function' && CSS.supports('field-sizing', 'content')
}

function fitTextarea(textarea: HTMLTextAreaElement, maxHeight: number) {
  textarea.style.height = 'auto'
  const next = `${Math.min(textarea.scrollHeight, maxHeight)}px`
  textarea.style.height = next
  textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden'
}

/**
 * Fallback autosizing for browsers without native CSS `field-sizing: content`.
 * Where `field-sizing: content` is supported (modern Safari / Chrome), the browser sizes the
 * textarea natively during layout — no inline `style.height` fight, no forced synchronous reflow
 * per keystroke, and no IME height lag.
 */
export function useAutosizeTextarea(ref: RefObject<HTMLTextAreaElement | null>, value: string, maxHeight = 240) {
  const native = supportsFieldSizing()

  useLayoutEffect(() => {
    if (native) return
    const node = ref.current
    if (!node) return
    fitTextarea(node, maxHeight)
  }, [native, ref, value, maxHeight])

  useLayoutEffect(() => {
    if (native) return
    const node = ref.current
    if (!node || typeof ResizeObserver === 'undefined') return
    let width = node.offsetWidth
    const observer = new ResizeObserver(() => {
      if (node.offsetWidth === width) return
      width = node.offsetWidth
      fitTextarea(node, maxHeight)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [native, ref, maxHeight])
}
