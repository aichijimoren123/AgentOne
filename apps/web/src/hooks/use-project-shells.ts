import { useEffect, useRef } from 'react'
import type { Shell } from '@/types'
import { useServerEvents } from '@/state/events-context'
import { useShells } from '@/state/shell-store'

/**
 * Keeps one project's terminals up to date: loads them when the project changes, then follows the
 * global `shells` events and reloads when anything opens, exits, or closes anywhere. Cheap: the list
 * is one small query, and a terminal session is at most a handful of rows.
 */
export function useProjectShells(projectId: string | null): Shell[] {
  const project = projectId ?? ''
  const shells = useShells((state) => (project ? state.byProject[project] : undefined))
  const load = useShells((state) => state.load)
  const loaded = useRef<string | null>(null)

  useEffect(() => {
    if (!project || loaded.current === project) return
    loaded.current = project
    void load(project)
  }, [project, load])

  useServerEvents((event) => {
    if (event.type === 'hello') {
      useShells.getState().reset()
      loaded.current = null
      if (project) void load(project)
      return
    }
    if (event.type === 'shells' && project) void load(project)
  })

  return shells ?? EMPTY
}

const EMPTY: Shell[] = []
