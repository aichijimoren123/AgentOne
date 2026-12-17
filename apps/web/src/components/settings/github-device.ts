import { useCallback, useEffect, useRef, useState } from 'react'
import * as api from '@/api/endpoints'
import { copyText } from '@/lib/clipboard'
import type { GitHubAccountStatus, GitHubDeviceStart } from '@/types'
import { pollDelay } from './github-data'

/** Renders the device-code sign-in: `children` gets the code, the countdown and the button to open GitHub. */
export type DeviceFlowView = {
  start: GitHubDeviceStart | null
  /** Seconds left for the code, or null before it starts. */
  expiresIn: number | null
  state: 'idle' | 'waiting' | 'expired' | 'denied' | 'error'
  error: string | null
  /** Copies the code and opens github.com/login/device (one tap, `user_activation_url` is not offered by GitHub). */
  open: () => void
  retry: () => void
}

/**
 * The device flow (docs/plan/github.md §4.3): GitHub shows a code that is typed on github.com once signed in there.
 * Polls only while the page is visible (a phone coming back from GitHub checks at once), and stops on an answer or
 * when the code runs out. The account is linked by `onLinked`, which stops the flow.
 */
export function useGitHubDevice(onLinked: (account: GitHubAccountStatus) => void) {
  const [start, setStart] = useState<GitHubDeviceStart | null>(null)
  const [state, setState] = useState<DeviceFlowView['state']>('idle')
  const [error, setError] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const interval = useRef(5)
  const linked = useRef(onLinked)
  useEffect(() => {
    linked.current = onLinked
  })

  // One tick a second for the countdown; the flow itself polls on its own interval.
  useEffect(() => {
    if (state !== 'waiting') return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [state])

  // Stable for the component's life, so a page can start the flow from an effect.
  const begin = useCallback(async () => {
    setState('waiting')
    setError(null)
    try {
      const next = await api.startGitHubDevice()
      interval.current = next.interval
      setStart(next)
      setNow(Date.now())
    } catch (reason) {
      setState('error')
      setError(reason instanceof Error ? reason.message : String(reason))
    }
  }, [])

  // Poll while waiting: immediately on becoming visible again (the user just came back from GitHub).
  useEffect(() => {
    if (state !== 'waiting' || !start) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const ask = async () => {
      if (stopped) return
      if (document.visibilityState === 'hidden') {
        timer = setTimeout(ask, pollDelay(interval.current))
        return
      }
      try {
        const answer = await api.pollGitHubDevice()
        if (stopped) return
        if (answer.status === 'linked') {
          setState('idle')
          linked.current(answer.account)
          return
        }
        if (answer.status === 'expired' || answer.status === 'denied' || answer.status === 'none') {
          setState(answer.status === 'none' ? 'expired' : answer.status)
          return
        }
        if (answer.status === 'error') {
          setState('error')
          setError(answer.error)
          return
        }
        if (answer.status === 'pending' || answer.status === 'slow_down') interval.current = answer.interval
      } catch {
        // A network blip: keep waiting, the code has time.
      }
      timer = setTimeout(ask, pollDelay(interval.current))
    }
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer)
        void ask()
      }
    }
    document.addEventListener('visibilitychange', onVisible)
    void ask()
    return () => {
      stopped = true
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [state, start])

  const view: DeviceFlowView = {
    start,
    expiresIn: start && state === 'waiting' ? Math.max(0, Math.ceil((start.expiresAt - now) / 1000)) : null,
    state,
    error,
    open: () => {
      if (!start) return
      void copyText(start.userCode).catch(() => {})
      window.open(start.verificationUri, '_blank', 'noopener,noreferrer')
    },
    retry: () => void begin(),
  }
  return { view, begin }
}
