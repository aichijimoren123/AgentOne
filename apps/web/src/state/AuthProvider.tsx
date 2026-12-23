import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { ApiError, setUnauthorizedHandler } from '@/api/client'
import * as api from '@/api/endpoints'
import { navigate } from '@/hooks/use-hash-route'
import type { Me } from '@/types'
import { AuthContext, type AuthContextValue, type ConnectionStatus } from './auth-context'

/** Owns the connection to the hub/desk and this browser's account session. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [attempt, setAttempt] = useState(0)
  const [status, setStatus] = useState<ConnectionStatus>('loading')
  const [me, setMe] = useState<Me | null>(null)
  const [registrationOpen, setRegistrationOpen] = useState(false)
  const [hubMode, setHubMode] = useState(false)
  const [publicUrl, setPublicUrl] = useState<string | undefined>(undefined)

  useEffect(() => {
    setUnauthorizedHandler(() => {
      setMe(null)
      setStatus('unauthenticated')
      void api
        .authStatus()
        .then((next) => {
          setRegistrationOpen(next.registrationOpen)
          setHubMode(next.mode === 'hub')
          setPublicUrl(next.publicUrl)
        })
        .catch(() => {})
    })
    return () => setUnauthorizedHandler(null)
  }, [])

  useEffect(() => {
    let cancelled = false
    setStatus('loading')

    api
      .authStatus()
      .then(async (auth) => {
        if (cancelled) return
        setRegistrationOpen(auth.registrationOpen)
        setHubMode(auth.mode === 'hub')
        setPublicUrl(auth.publicUrl)
        if (!auth.authenticated) {
          setMe(null)
          setStatus('unauthenticated')
          return
        }
        const profile = auth.me ?? (await api.authMe())
        if (cancelled) return
        setMe(profile)
        setStatus('ready')
      })
      .catch((error: unknown) => {
        if (cancelled) return
        if (error instanceof ApiError && error.status === 401) {
          setMe(null)
          setStatus('unauthenticated')
          return
        }
        setStatus('offline')
      })

    return () => {
      cancelled = true
    }
  }, [attempt])

  const retry = useCallback(() => setAttempt((value) => value + 1), [])

  const login = useCallback(async (email: string, password: string) => {
    const profile = await api.login(email, password)
    setMe(profile)
    setRegistrationOpen(false)
    setHubMode(profile.mode === 'hub')
    setPublicUrl(profile.publicUrl)
    setStatus('ready')
    if (profile.mode === 'hub') navigate('')
  }, [])

  const register = useCallback(async (email: string, password: string) => {
    const profile = await api.registerOwner(email, password)
    setMe(profile)
    setRegistrationOpen(false)
    setHubMode(profile.mode === 'hub')
    setPublicUrl(profile.publicUrl)
    setStatus('ready')
    if (profile.mode === 'hub') navigate('')
  }, [])

  const logout = useCallback(async () => {
    try {
      await api.logout()
    } catch {
      // The server may already be gone; clear local auth state either way.
    }
    setMe(null)
    api.setTerminal(null)
    navigate('')
    setStatus('unauthenticated')
    void api
      .authStatus()
      .then((next) => {
        setRegistrationOpen(next.registrationOpen)
        setHubMode(next.mode === 'hub')
        setPublicUrl(next.publicUrl)
      })
      .catch(() => {})
  }, [])

  const setDisplayName = useCallback(async (name: string) => {
    const user = await api.setDisplayName(name)
    setMe((current) => (current ? { ...current, user } : current))
  }, [])

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      me,
      registrationOpen,
      hubMode,
      publicUrl,
      login,
      register,
      retry,
      logout,
      setDisplayName,
    }),
    [status, me, registrationOpen, hubMode, publicUrl, login, register, retry, logout, setDisplayName],
  )

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
