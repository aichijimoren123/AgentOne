import { useCallback, useLayoutEffect, useRef, type UIEvent } from 'react'

const THRESHOLD_PX = 80

/**
 * Keeps a scroll container pinned to the bottom while `content` changes, unless the
 * reader has scrolled up. Changing `resetKey` (e.g. switching chats) re-pins it.
 */
export function useStickToBottom<T extends HTMLElement>(content: unknown, resetKey: unknown) {
  const ref = useRef<T>(null)
  const pinned = useRef(true)

  useLayoutEffect(() => {
    pinned.current = true
  }, [resetKey])

  useLayoutEffect(() => {
    const node = ref.current
    if (node && pinned.current) node.scrollTop = node.scrollHeight
  }, [content, resetKey])

  const onScroll = useCallback((event: UIEvent<T>) => {
    const node = event.currentTarget
    pinned.current = node.scrollHeight - node.scrollTop - node.clientHeight < THRESHOLD_PX
  }, [])

  return { ref, onScroll }
}
