import { useLayoutEffect, type RefObject } from 'react'

/**
 * Grows a textarea with its content up to `maxHeight`, then scrolls.
 * Re-measures when the textarea's width changes (window resize, sidebar toggle), since wrapping changes with it.
 */
export function useAutosizeTextarea(ref: RefObject<HTMLTextAreaElement | null>, value: string, maxHeight = 240) {
  useLayoutEffect(() => {
    const node = ref.current
    if (!node) return

    function fit(textarea: HTMLTextAreaElement) {
      textarea.style.height = 'auto'
      textarea.style.height = `${Math.min(textarea.scrollHeight, maxHeight)}px`
      textarea.style.overflowY = textarea.scrollHeight > maxHeight ? 'auto' : 'hidden'
    }

    fit(node)

    let width = node.offsetWidth
    const observer = new ResizeObserver(() => {
      if (node.offsetWidth === width) return
      width = node.offsetWidth
      fit(node)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [ref, value, maxHeight])
}
