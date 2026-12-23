import { useEffect, useLayoutEffect, useRef } from 'react'

/** How long to wait for the browser's popstate after unwinding, before going on without it. */
const UNWIND_FALLBACK_MS = 400

/**
 * A phone sheet's history entries, the way the Settings sheet keeps them: one when it opens and one more for each
 * page opened inside it, stored under `key` in the entry's state. The system Back (an iOS edge swipe, Android's
 * Back) then walks back inside the sheet before it closes it, and the page under the sheet stays where it was.
 *
 * `onDepth` hears where history landed: `0` means the sheet's own entry is gone (close it), `1` its first page,
 * and so on; the event is there when it was a Back or Forward. Closing the sheet any other way (✕, a swipe) drops the entries it pushed.
 */
export function useSheetHistory(key: string, open: boolean, onDepth: (depth: number, event?: PopStateEvent) => void) {
  const onDepthRef = useRef(onDepth)
  useLayoutEffect(() => {
    onDepthRef.current = onDepth
  })
  const wasOpen = useRef(false)
  const depthOf = () => sheetDepth(key)
  const push = (depth: number) => pushSheetEntry(key, depth)

  // An entry when the sheet opens; closed by ✕ or a swipe, the entries it pushed go.
  useEffect(() => {
    if (open && !wasOpen.current && sheetDepth(key) === 0) pushSheetEntry(key, 1)
    if (!open && wasOpen.current && sheetDepth(key) > 0) history.go(-sheetDepth(key))
    wasOpen.current = open
  }, [key, open])

  useEffect(() => {
    if (!open) return
    const onPop = (event: PopStateEvent) => onDepthRef.current(sheetDepth(key), event)
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [key, open])

  return {
    /** Opens a page inside the sheet, with an entry of its own so the system Back returns here. Returns its depth. */
    pushPage() {
      const depth = Math.max(1, depthOf()) + 1
      push(depth)
      return depth
    },
    /** The sheet's own Back: through history when the page has an entry, so Forward stays honest. */
    back() {
      const depth = depthOf()
      if (depth > 1) history.back()
      else onDepthRef.current(0)
    },
    /**
     * Closes the sheet for good and then runs `then` (opening what was just added, say). The sheet's entries
     * go first: a page pushed while they were still there would be undone by the unwind.
     */
    leave(then: () => void) {
      const depth = depthOf()
      if (depth === 0) {
        onDepthRef.current(0)
        then()
        return
      }
      let done = false
      const finish = () => {
        if (done) return
        done = true
        window.removeEventListener('popstate', finish)
        window.clearTimeout(timer)
        onDepthRef.current(0)
        then()
      }
      window.addEventListener('popstate', finish)
      const timer = window.setTimeout(finish, UNWIND_FALLBACK_MS)
      history.go(-depth)
    },
  }
}

/** This sheet's depth in the current history entry: 0 when the entry is not one of its own. */
function sheetDepth(key: string) {
  const value = (history.state as Record<string, unknown> | null)?.[key]
  return typeof value === 'number' ? value : 0
}

function pushSheetEntry(key: string, depth: number) {
  history.pushState({ ...history.state, [key]: depth }, '', location.href)
}
