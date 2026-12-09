import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import * as api from '@/api/endpoints'
import { MOBILE_HOST_STATE, navigate, useHashRoute } from '@/hooks/use-hash-route'
import { openEventStream } from '@/lib/event-stream'
import { deferOpen, listenForOpenRequests } from '@/lib/push'
import type { Terminal, TerminalProfile } from '@/types'
import { useAuth } from './auth-context'
import type { StreamEvent } from './events-context'
import { TerminalContext, type TerminalContextValue } from './terminal-context'

const HUB_TYPES: StreamEvent['type'][] = ['hello', 'devices', 'terminals']

/**
 * On a hub, owns the user's host list, tracks which host (if any) is open via the URL hash,
 * and keeps the hub's SSE stream fresh. On a standalone desk it passes through cleanly.
 */
export function TerminalProvider({ children }: { children: ReactNode }) {
  const { me } = useAuth()
  const route = useHashRoute()
  const hub = me?.mode === 'hub'
  const [terminals, setTerminals] = useState<Terminal[]>(() => me?.terminals ?? [])
  const [rememberedId, setRememberedId] = useState<string | null>(null)
  /** The loaded profile and the host it belongs to, so a switch never shows the old one. */
  const [loaded, setLoaded] = useState<{ id: string; profile: TerminalProfile } | null>(null)
  const listeners = useRef(new Set<(event: StreamEvent) => void>())

  useEffect(() => {
    setTerminals(me?.terminals ?? [])
  }, [me])

  const requestedId = hub && route.name === 'chat' ? (route.hostId ?? null) : null
  const activeRouteHost = !hub
    ? null
    : route.name === 'hosts'
      ? null
      : route.name === 'chat'
        ? (route.hostId ?? null)
        : rememberedId

  useEffect(() => {
    if (!hub) return
    if (route.name === 'hosts') setRememberedId(null)
    else if (route.name === 'chat') setRememberedId(route.hostId ?? null)
  }, [hub, route])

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

  const current = hub && activeRouteHost ? (terminals.find((item) => item.id === activeRouteHost) ?? null) : null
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

  const select = useCallback((id: string | null) => {
    setRememberedId(id)
    const openingHostOnPhone = id !== null && window.matchMedia('(max-width: 767px)').matches
    navigate(
      id ? `/hosts/${encodeURIComponent(id)}` : '',
      openingHostOnPhone ? { state: MOBILE_HOST_STATE } : undefined,
    )
  }, [])

  useEffect(() => {
    return listenForOpenRequests((sessionId, targetTerminalId) => {
      if (hub && targetTerminalId) {
        if (targetTerminalId !== api.currentTerminal()) {
          deferOpen(sessionId)
          select(targetTerminalId)
          return
        }
        navigate(`/hosts/${encodeURIComponent(targetTerminalId)}`)
      } else if (!hub) {
        navigate('')
      }
      deferOpen(sessionId)
      window.dispatchEvent(new CustomEvent('agent-desk:open-session', { detail: sessionId }))
    })
  }, [hub, select])

  const subscribeHub = useCallback((listener: (event: StreamEvent) => void) => {
    listeners.current.add(listener)
    return () => {
      listeners.current.delete(listener)
    }
  }, [])

  const value = useMemo<TerminalContextValue>(
    () => ({ hub, terminals, current, requestedId, profile, select, refresh, subscribeHub }),
    [hub, terminals, current, requestedId, profile, select, refresh, subscribeHub],
  )

  return <TerminalContext.Provider value={value}>{children}</TerminalContext.Provider>
}
