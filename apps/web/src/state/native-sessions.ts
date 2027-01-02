import { useCallback, useEffect, useMemo, useState } from 'react'
import { changeNativeVisibility, listNativeSessions } from '@/api/endpoints'
import { useHashRoute } from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import type { Project, Session } from '@/types'
import { useRuntimes } from './runtimes'

const empty = { ids: '', sessions: [] as Session[], hidden: [] as string[], loading: false, error: false }

/** Keep native discovery separate from the regular list, which SSE reconnects may replace. */
export function useNativeSessions(
  projects: Project[],
  online: boolean,
  notify: (text: string) => void,
  closeHidden: (id: string) => void,
  activeId: string | null,
) {
  const runtime = useRuntimes((state) => state.runtimes.find((item) => item.available && item.nativeSessions)?.id)
  const phone = useMediaQuery('(max-width: 767px)')
  const route = useHashRoute()
  const workspace = phone && route.name === 'chat' ? route.projectId : null
  const viewed = !phone || (route.name === 'chat' && route.sessionId === activeId)
  const ids =
    online && runtime
      ? projects
          .filter((p) => !phone || p.id === workspace)
          .map((p) => p.id)
          .join(',')
      : ''
  const [snapshot, setSnapshot] = useState(empty)
  const index = snapshot.ids === ids && runtime && online ? snapshot : empty
  const [revision, setRevision] = useState(0)
  const refresh = useCallback(() => setRevision((n) => n + 1), [])
  useEffect(() => {
    if (!ids || !runtime) return
    let generation = 0
    async function load() {
      const key = ++generation
      if (document.hidden || !runtime) {
        setSnapshot(empty)
        return
      }
      setSnapshot({ ...empty, ids, loading: true })
      const sessions = new Map<string, Session>()
      const hidden = new Set<string>()
      let scope: string | null = null
      let previewed = false
      try {
        const projectIds = ids.split(',')
        for (const id of projectIds) {
          let cursor: string | null = null
          const visited = new Set<string>()
          do {
            const page = await listNativeSessions(id, runtime, cursor)
            if (key !== generation) return
            if (scope && page.scope && scope !== page.scope) throw new Error('Account changed')
            scope = page.scope ?? scope
            for (const session of page.sessions) sessions.set(session.id, session)
            for (const handle of page.hidden) hidden.add(handle)
            cursor = page.nextCursor
            if (cursor && visited.has(cursor)) throw new Error('Repeated cursor')
            if (cursor) visited.add(cursor)
            if (!previewed && sessions.size && (cursor || id !== projectIds.at(-1))) {
              previewed = true
              setSnapshot({ ...empty, ids, sessions: [...sessions.values()], loading: true })
            }
          } while (cursor)
        }
        setSnapshot({ ids, sessions: [...sessions.values()], hidden: [...hidden], loading: false, error: false })
      } catch {
        if (key === generation) setSnapshot({ ...empty, ids, error: true })
      }
    }
    const reload = () => void load()
    reload()
    document.addEventListener('visibilitychange', reload)
    return () => {
      generation++
      document.removeEventListener('visibilitychange', reload)
    }
  }, [ids, runtime, revision])

  const native = useMemo(
    () =>
      runtime
        ? {
            loading: index.loading || Boolean(ids && !index.ids),
            error: index.error,
            hidden: index.hidden.length,
            refresh,
            hide(id: string) {
              void changeNativeVisibility(id, 'hide')
                .then(() => {
                  closeHidden(id)
                  refresh()
                })
                .catch(() => notify('Could not hide this chat.'))
            },
            restore() {
              void Promise.allSettled(index.hidden.map((id) => changeNativeVisibility(id, 'restore'))).then(
                (results) => {
                  if (results.some((r) => r.status === 'rejected')) notify('Could not restore every chat.')
                  refresh()
                },
              )
            },
          }
        : undefined,
    [index, ids, notify, refresh, runtime, closeHidden],
  )
  return { native, external: index.sessions, viewed }
}
