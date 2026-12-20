import { useCallback, useEffect, useRef, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'

export type McpSignInPhase =
  | { kind: 'starting' }
  /** `callback`: the provider's redirect finishes it (through the hub), nothing to paste. */
  | { kind: 'waiting'; id: string; authorizationUrl: string; redirectUrl: string; mode: 'callback' | 'paste' }
  | { kind: 'done' }
  | { kind: 'failed'; message: string }

/**
 * Signing in to an OAuth MCP server. Desktop opens the provider immediately; the phone waits for a tap.
 * On a host behind a hub the provider's redirect comes back through the hub and finishes it by itself
 * (docs/plan/mcp-oauth-hub-callback.md). Otherwise the user pastes the address bar back, unless the browser
 * is on the host and the loopback callback finishes it (docs/plan/plugins-and-models.md, D6).
 */
export function useMcpSignIn(
  name: string,
  projectId: string | null,
  options?: { openOnStart?: boolean; onDone?: () => void },
) {
  const [phase, setPhase] = useState<McpSignInPhase>({ kind: 'starting' })
  const phaseRef = useRef(phase)
  const [pasted, setPasted] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const closeStream = useRef<(() => void) | null>(null)
  const startedOnce = useRef(false)
  const onDoneRef = useRef(options?.onDone)
  const openOnStart = options?.openOnStart ?? false

  useEffect(() => {
    phaseRef.current = phase
    onDoneRef.current = options?.onDone
  })

  const start = useCallback(async () => {
    setPhase({ kind: 'starting' })
    setError(null)
    try {
      const result = await api.startMcpSignIn(projectId, name)
      if (!result.authorizationUrl) {
        setPhase({ kind: 'done' })
        return
      }
      if (openOnStart) window.open(result.authorizationUrl, '_blank', 'noopener')
      setPhase({
        kind: 'waiting',
        id: result.id,
        authorizationUrl: result.authorizationUrl,
        redirectUrl: result.redirectUrl,
        mode: result.mode ?? 'paste',
      })
    } catch (reason) {
      setPhase({ kind: 'failed', message: errorMessage(reason, 'Could not start the sign-in.') })
    }
  }, [name, openOnStart, projectId])

  useEffect(() => {
    if (startedOnce.current) return
    startedOnce.current = true
    void start()
    return () => {
      closeStream.current?.()
      const current = phaseRef.current
      if (current.kind === 'waiting') void api.cancelMcpSignIn(current.id).catch(() => {})
    }
  }, [start])

  useEffect(() => {
    if (phase.kind !== 'waiting') return
    const source = new EventSource(api.mcpSignInStreamUrl(phase.id))
    source.addEventListener('status', (event) => {
      if (!(event instanceof MessageEvent)) return
      const status = JSON.parse(event.data) as { state?: 'pending' | 'done' | 'failed'; error?: string }
      if (status.state === 'done') {
        closeStream.current?.()
        setPhase({ kind: 'done' })
      } else if (status.state === 'failed' || status.error) {
        closeStream.current?.()
        setPhase({ kind: 'failed', message: status.error ?? 'The sign-in failed.' })
      }
    })
    closeStream.current = () => source.close()
    return () => {
      source.close()
      closeStream.current = null
    }
  }, [phase])

  useEffect(() => {
    if (phase.kind === 'done') onDoneRef.current?.()
  }, [phase])

  async function paste() {
    if (phase.kind !== 'waiting' || busy || !pasted.trim()) return
    setBusy(true)
    setError(null)
    try {
      await api.pasteMcpSignIn(phase.id, pasted.trim())
      setPasted('')
    } catch (reason) {
      setError(errorMessage(reason, 'That URL did not work.'))
    } finally {
      setBusy(false)
    }
  }

  return { phase, pasted, setPasted, error, busy, paste, retry: start }
}
