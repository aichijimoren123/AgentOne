import { createContext, useContext } from 'react'
import type { Me } from '@/types'

export type ConnectionStatus = 'loading' | 'offline' | 'unauthenticated' | 'ready'

export type AuthContextValue = {
  status: ConnectionStatus
  me: Me | null
  registrationOpen: boolean
  hubMode: boolean
  publicUrl?: string
  login: (email: string, password: string) => Promise<void>
  register: (email: string, password: string) => Promise<void>
  retry: () => void
  logout: () => Promise<void>
  /** Saves what the app calls this person; empty clears it. */
  setDisplayName: (name: string) => Promise<void>
}

export const AuthContext = createContext<AuthContextValue | null>(null)

export function useAuth() {
  const value = useContext(AuthContext)
  if (!value) throw new Error('useAuth must be used inside <AuthProvider>')
  return value
}
