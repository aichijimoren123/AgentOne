import { createContext, useContext } from 'react'
import type { StreamEvent } from './events-context'
import type { Terminal, TerminalProfile } from '@/types'

export type TerminalContextValue = {
  /** This server is a hub; chats come from the selected terminal. False on a standalone desk. */
  hub: boolean
  terminals: Terminal[]
  /** The terminal the app shows. Null on a standalone desk. */
  current: Terminal | null
  /** Its data folders, once loaded. */
  profile: TerminalProfile | null
  select: (id: string) => void
  refresh: () => Promise<void>
  /** Events from the hub's own stream (devices, terminals). Nothing on a standalone desk. */
  subscribeHub: (listener: (event: StreamEvent) => void) => () => void
}

export const TerminalContext = createContext<TerminalContextValue | null>(null)

export function useTerminals() {
  const value = useContext(TerminalContext)
  if (!value) throw new Error('useTerminals must be used inside <TerminalProvider>')
  return value
}
