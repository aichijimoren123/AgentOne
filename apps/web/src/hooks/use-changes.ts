import { useCallback, useEffect, useRef, useState } from 'react'
import { parsePatchFiles, type FileDiffMetadata } from '@pierre/diffs'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { useServerEvents } from '@/state/events-context'
import type { ChangeList } from '@/types'

export type LoadedChanges = {
  list: ChangeList
  /** Parsed diff of each file in the patch, by repository-relative path. */
  diffs: Map<string, FileDiffMetadata>
  /** The patch left some files out to stay small; they are listed without a diff. */
  patchTruncated: boolean
}

/**
 * One cut of a project's changes: the file list (for the bar, rows and tree) and the patch (for the
 * diffs), loaded together. Reloads when the query changes, when `refresh` is called, when an agent turn
 * in this project ends, and when the window comes back into focus.
 */
export function useChanges(projectId: string, query: api.ChangesQuery) {
  const [data, setData] = useState<LoadedChanges | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)
  const [token, setToken] = useState(0)
  const refresh = useCallback(() => setToken((n) => n + 1), [])
  const key = `${projectId}|${query.mode}|${query.sessionId ?? ''}|${query.turnId ?? ''}|${query.ignoreWhitespace ? 1 : 0}`
  const latestKey = useRef(key)

  useEffect(() => {
    latestKey.current = key
    let stale = false
    setLoading(true)
    void Promise.all([api.listChanges(projectId, query), api.changesPatch(projectId, query)])
      .then(([list, { patch, truncated }]) => {
        if (stale) return
        const diffs = new Map<string, FileDiffMetadata>()
        for (const parsed of parsePatchFiles(patch)) {
          for (const file of parsed.files) diffs.set(file.name, file)
        }
        setData({ list, diffs, patchTruncated: truncated })
        setError(null)
      })
      .catch((reason: unknown) => {
        if (!stale) setError(errorMessage(reason, 'Could not read the changes.'))
      })
      .finally(() => {
        if (!stale) setLoading(false)
      })
    return () => {
      stale = true
    }
    // `key` covers every field of `query` that changes the result.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, token])

  // An agent turn in this project just ended: it may have written files.
  useServerEvents((event) => {
    if (event.type === 'hello') refresh()
    if (event.type === 'session' && event.session.projectId === projectId && event.session.status === 'settled') {
      refresh()
    }
  })

  useEffect(() => {
    window.addEventListener('focus', refresh)
    return () => window.removeEventListener('focus', refresh)
  }, [refresh])

  return { data, error, loading, refresh }
}
