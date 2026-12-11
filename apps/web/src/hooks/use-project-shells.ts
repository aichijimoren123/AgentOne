import { useEffect, useMemo, useRef } from 'react'
import type { PanelScope } from '@/api/endpoints'
import type { Shell } from '@/types'
import { useServerEvents } from '@/state/events-context'
import { useShells } from '@/state/shell-store'

/**
 * Keeps one project's terminals up to date: loads them when the project changes, then follows the
 * global `shells` events and reloads when anything opens, exits, or closes anywhere. Cheap: the list
 * is one small query, and a terminal session is at most a handful of rows.
 *
 * Only the terminals of `scope`'s folder come back: the project folder's, or those of the chat whose
 * worktree the panel follows (docs/plan/lody-m2.md §4.3).
 */
export function useProjectShells(scope: PanelScope | null): Shell[] {
  const project = scope?.projectId ?? ''
  const chatId = scope?.chatId ?? null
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

  return useMemo(() => (shells ?? EMPTY).filter((shell) => (shell.sessionId ?? null) === chatId), [shells, chatId])
}

const EMPTY: Shell[] = []
