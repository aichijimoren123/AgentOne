import { useCallback, useContext, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { EventsContext } from '@/state/events-context'
import { useTerminals } from '@/state/terminal-context'

/** The last answer and the host it is from, so the row is there at once when Settings opens again. */
let last: { host: string; enabled: boolean } | null = null

export function resetRichRepliesCache() {
  last = null
}

/**
 * Whether the host's agent is told it can draw ```ui blocks (docs/plan/intelligent-ui.md §7), for the phone list and
 * the desktop's General. `enabled` is null while it is not known: loading, no host open, or a host too old to have it;
 * the row is left out then.
 */
export function useRichReplies() {
  const { hub, current } = useTerminals()
  const events = useContext(EventsContext)
  const host = hub ? (current?.online ? current.id : null) : 'local'
  const [state, setState] = useState(last)
  const [error, setError] = useState<string | null>(null)

  const store = useCallback((from: string, enabled: boolean) => {
    last = { host: from, enabled }
    setState(last)
  }, [])

  useEffect(() => {
    if (!host) return
    let live = true
    const load = () =>
      void api.getRichReplies().then(
        (enabled) => live && store(host, enabled),
        () => {},
      )
    load()
    const stop = events?.subscribe((event) => {
      if (event.type === 'plugins' || event.type === 'hello') load()
    })
    return () => {
      live = false
      stop?.()
    }
  }, [host, events, store])

  const enabled = state && state.host === host ? state.enabled : null

  /** Moves the switch at once, and back if the host refuses. */
  async function change(next: boolean) {
    if (!host || enabled === null) return
    setError(null)
    store(host, next)
    try {
      store(host, await api.setRichReplies(next))
    } catch (reason) {
      store(host, enabled)
      setError(errorMessage(reason, 'Could not change rich replies.'))
    }
  }

  return { enabled, error, change }
}
