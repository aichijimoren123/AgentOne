import { useCallback, useEffect, useRef, useState } from 'react'

/** A single transient message (toast) that clears itself. */
export function useNotice(durationMs = 4200) {
  const [notice, setNotice] = useState<string | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const dismiss = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    setNotice(null)
  }, [])

  const notify = useCallback(
    (message: string) => {
      if (timer.current) clearTimeout(timer.current)
      setNotice(message)
      timer.current = setTimeout(() => setNotice(null), durationMs)
    },
    [durationMs],
  )

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current)
    },
    [],
  )

  return { notice, notify, dismiss }
}
