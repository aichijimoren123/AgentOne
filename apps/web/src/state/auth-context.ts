import { createContext, useContext } from 'react'
import type { Me } from '@/types'

export type ConnectionStatus = 'loading' | 'offline' | 'unpaired' | 'ready'

export type AuthContextValue = {
  status: ConnectionStatus
  me: Me | null
  pairing: { busy: boolean; error: string | null }
  pair: (code: string) => Promise<void>
  retry: () => void
  logout: () => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>')
  return value
}
