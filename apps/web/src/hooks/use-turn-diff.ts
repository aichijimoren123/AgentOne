import { useEffect, useState } from 'react'
import { parsePatchFiles, type FileDiffMetadata } from '@pierre/diffs'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { useServerEvents } from '@/state/events-context'
import type { ChangedFile } from '@/types'

export type TurnDiff = {
  /** The turn's files with their line counts, as git sees them now. */
  files: ChangedFile[]
  additions: number
  deletions: number
  /** Parsed diff of each file, by repository-relative path; absent until `withPatch` loads it. */
  diffs: Map<string, FileDiffMetadata> | null
  /** The project folder inside the repository, to turn a turn's paths into git's. */
  prefix: string
  patchTruncated: boolean
}

/** The last result per turn, so a card scrolled back into view (or the sheet opened over it) shows at once. */
const cache = new Map<string, TurnDiff>()

/**
 * One chat turn's changes on a phone (DESIGN.md → Phone → Changes): the files it wrote with line counts for the
 * card, and, with `withPatch`, each file's diff for the sheet. The same requests the desktop Changes panel makes
 * in turn mode. Reloads when a turn in this project ends.
 */
export function useTurnDiff(
  input: { projectId: string; sessionId: string; turnId: string } | null,
  { withPatch = false }: { withPatch?: boolean } = {},
) {
  const key = input ? `${input.projectId}|${input.sessionId}|${input.turnId}` : null
  const [data, setData] = useState<TurnDiff | null>(() => (key ? (cache.get(key) ?? null) : null))
  const [error, setError] = useState<string | null>(null)
  const [token, setToken] = useState(0)
  const [shownKey, setShownKey] = useState(key)
  if (shownKey !== key) {
    setShownKey(key)
    setData(key ? (cache.get(key) ?? null) : null)
    setError(null)
  }

  useServerEvents((event) => {
    if (!input) return
    if (event.type === 'hello') setToken((n) => n + 1)
    if (event.type === 'session' && event.session.projectId === input.projectId && event.session.status === 'settled') {
      setToken((n) => n + 1)
    }
  })

  useEffect(() => {
    if (!input || !key) return
    let stale = false
    const query: api.ChangesQuery = { mode: 'turn', sessionId: input.sessionId, turnId: input.turnId }
    const cached = cache.get(key)
    const patch = withPatch ? api.changesPatch(input.projectId, query) : Promise.resolve(null)
    void Promise.all([api.listChanges(input.projectId, query), patch])
      .then(([list, patched]) => {
        if (stale) return
        if (!list.git) {
          setError('This project is not a git repository.')
          return
        }
        let diffs = cached?.diffs ?? null
        if (patched) {
          diffs = new Map()
          for (const parsed of parsePatchFiles(patched.patch)) {
            for (const file of parsed.files) diffs.set(file.name, file)
          }
        }
        const next: TurnDiff = {
          files: list.files,
          additions: list.additions,
          deletions: list.deletions,
          diffs,
          prefix: list.prefix,
          patchTruncated: patched?.truncated ?? cached?.patchTruncated ?? false,
        }
        cache.set(key, next)
        setData(next)
        setError(null)
      })
      .catch((reason: unknown) => {
        if (!stale) setError(errorMessage(reason, 'Could not read the changes.'))
      })
    return () => {
      stale = true
    }
    // `key` stands for `input`; a new object with the same ids is the same request.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, withPatch, token])

  return { data, error }
}

/** A turn's path is relative to the project folder; git's may carry the folder's prefix inside the repository. */
export function findFile(data: TurnDiff, path: string) {
  const prefixed = data.prefix ? `${data.prefix}/${path}` : path
  return data.files.find((item) => item.path === path || item.path === prefixed || item.oldPath === path) ?? null
}
