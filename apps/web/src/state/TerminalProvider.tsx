import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as api from '@/api/endpoints'
import { TerminalOnboarding } from '@/components/terminals/TerminalOnboarding'
import { openEventStream } from '@/lib/event-stream'
import { readStored, writeStored } from '@/lib/storage'
import type { Terminal, TerminalProfile } from '@/types'
import { useAuth } from './auth-context'
import type { StreamEvent } from './events-context'
import { TerminalContext, type TerminalContextValue } from './terminal-context'

const TERMINAL_KEY = 'agent-desk.terminal'
const HUB_TYPES: StreamEvent['type'][] = ['hello', 'devices', 'terminals']

/**
 * On a hub, picks the terminal the app talks to and keeps the terminal list fresh. Everything under
 * it is keyed by that terminal, so switching reloads chats, projects, and models from the new one.
 * On a standalone desk it does nothing.
 */
export function TerminalProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth()
  const hub = me?.mode === 'hub'
  const [terminals, setTerminals] = useState<Terminal[]>(() => me?.terminals ?? [])
  const [chosen, setChosen] = useState<string | null>(() => readStored(TERMINAL_KEY))
  /** The loaded profile and the terminal it belongs to, so a switch never shows the old one. */
  const [loaded, setLoaded] = useState<{ id: string; profile: TerminalProfile } | null>(null)
  const listeners = useRef(new Set<(event: StreamEvent) => void>())

  const refresh = useCallback(async () => {
    if (!hub) return
    setTerminals(await api.listTerminals())
  }, [hub])

  useEffect(() => {
    if (!hub) return
    return openEventStream(api.HUB_EVENTS_URL, HUB_TYPES, (type, data) => {
      const event = (type === 'hello' ? { type } : data) as StreamEvent
      if (event.type === 'terminals' || event.type === 'hello') void refresh().catch(() => {})
      for (const listener of listeners.current) listener(event)
    })
  }, [hub, refresh])

  // The stored choice if it still exists, else the first online terminal, else the first.
  const current = hub
    ? (terminals.find((item) => item.id === chosen) ?? terminals.find((item) => item.online) ?? terminals[0] ?? null)
    : null
  // Set before children render, so their first requests already go to this terminal.
  api.setTerminal(current?.id ?? null)

  const currentId = current?.id ?? null
  const online = current?.online ?? false
  useEffect(() => {
    if (!currentId || !online) return
    let cancelled = false
    api
      .terminalProfile()
      .then((profile) => {
        if (!cancelled) setLoaded({ id: currentId, profile })
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [currentId, online])
  const profile = loaded?.id === currentId ? loaded.profile : null

  const select = useCallback((id: string) => {
    setChosen(id)
    writeStored(TERMINAL_KEY, id)
  }, [])

  const subscribeHub = useCallback((listener: (event: StreamEvent) => void) => {
    listeners.current.add(listener)
    return () => {
      listeners.current.delete(listener)
    }
  }, [])

  const value = useMemo<TerminalContextValue>(
    () => ({ hub, terminals, current, profile, select, refresh, subscribeHub }),
    [hub, terminals, current, profile, select, refresh, subscribeHub],
  )

  return (
    <TerminalContext.Provider value={value}>
      {hub && !current ? <TerminalOnboarding /> : <Fragment key={currentId ?? 'desk'}>{children}</Fragment>}
    </TerminalContext.Provider>
  )
}
