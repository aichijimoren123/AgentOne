import { useEffect, useState } from 'react'
import * as api from '@/api/endpoints'
import type { Project, Terminal } from '@/types'

export type DeviceWorkspaces =
  { state: 'ready'; projects: Project[]; chats: Record<string, number> } | { state: 'failed' }

/** The last load, so coming back to All devices shows the lists at once while they are read again. */
let cache: Record<string, DeviceWorkspaces> = {}

/** Every online device's workspaces and how many chats each has. A device still loading has no entry. */
export function useDeviceWorkspaces(terminals: Terminal[]): Record<string, DeviceWorkspaces> {
  const [loaded, setLoaded] = useState(cache)
  // Read again when a device comes or goes, not on every refresh of the same list.
  const online = JSON.stringify(terminals.filter((item) => item.online).map((item) => item.id))
  useEffect(() => {
    let cancelled = false
    for (const id of JSON.parse(online) as string[]) {
      const done = (value: DeviceWorkspaces) => {
        if (cancelled) return
        cache = { ...cache, [id]: value }
        setLoaded(cache)
      }
      api
        .listDeviceWorkspaces(id)
        .then(({ projects, sessions }) => {
          const chats: Record<string, number> = {}
          for (const session of sessions) chats[session.projectId] = (chats[session.projectId] ?? 0) + 1
          done({ state: 'ready', projects, chats })
        })
        .catch(() => done({ state: 'failed' }))
    }
    return () => {
      cancelled = true
    }
  }, [online])
  return loaded
}
