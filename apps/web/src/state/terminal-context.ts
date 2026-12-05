import { createContext, useContext } from 'react'
import type { StreamEvent } from './events-context'
import type { Terminal, TerminalProfile } from '@/types'

export type TerminalContextValue = {
  /** This server is a hub; chats come from the selected host. False on a standalone desk. */
  hub: boolean
  terminals: Terminal[]
  /** The host currently open. Null on a standalone desk or when viewing the host list. */
  current: Terminal | null
  /** Set when the URL points at `#/hosts/:id`, even if that host no longer exists. */
  requestedId: string | null
  /** Its data folders, once loaded. */
  profile: TerminalProfile | null
  select: (id: string | null) => void
  refresh: () => Promise<void>
  /** Events from the hub's own stream (sessions, terminals). Nothing on a standalone desk. */
  subscribeHub: (listener: (event: StreamEvent) => void) => () => void
}

export const TerminalContext = createContext<TerminalContextValue | null>(null)

export function useTerminals() {
  const value = useContext(TerminalContext)
  if (!value) throw new Error('useTerminals must be used inside <TerminalProvider>')
  return value
}
