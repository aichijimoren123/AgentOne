import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import type { Me } from '@/types'
import { AuthContext, type AuthContextValue, type ConnectionStatus } from './auth-context'

/** Owns the connection to the local server and this browser's pairing. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<ConnectionStatus>('loading')
  const [me, setMe] = useState<Me | null>(null)
  const [pairingBusy, setPairingBusy] = useState(false)
  const [pairingError, setPairingError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setStatus('loading')

    api
      .whoami()
      .then((who) => {
        if (cancelled) return
        if (!who.paired) {
          setStatus('unpaired')
          return
        }
        setMe({
          device: who.device,
          dataDir: who.dataDir,
          agentDir: who.agentDir,
          version: who.version,
          local: who.local,
          mode: who.mode,
          terminals: who.terminals,
        })
        setStatus('ready')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        setStatus(error instanceof ApiError && error.status === 401 ? 'unpaired' : 'offline')
      })

    return () => {
      cancelled = true
    }
  }, [attempt])

  const retry = useCallback(() => setAttempt((value) => value + 1), [])

  const pair = useCallback(async (code: string) => {
    setPairingBusy(true)
    setPairingError(null)
    try {
      await api.pair(code)
      setAttempt((value) => value + 1)
    } catch (error) {
      setPairingError(errorMessage(error, 'Could not pair this browser.'))
    } finally {
      setPairingBusy(false)
    }
  }, [])

  const logout = useCallback(async () => {
    try {
      await api.logout()
    } catch {
      // The server may already be gone; this browser forgets the pairing either way.
    }
    setMe(null)
    setStatus('unpaired')
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      me,
      pairing: { busy: pairingBusy, error: pairingError },
      pair,
      retry,
      logout,
    }),
    [status, me, pairingBusy, pairingError, pair, retry, logout],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
