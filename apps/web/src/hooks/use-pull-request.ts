import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { useServerEvents } from '@/state/events-context'
import type { PullRequestDetail, PullRequestFiles, PullRequestSummary } from '@/types'

/**
 * A chat's pull request (docs/plan/desk-gaps.md D18): the summary behind the chat's View PR button, and the
 * detail and files behind the PR page. Each answer is kept per chat while the app is open, so the page pushed
 * from the button shows the header at once and going back and forth does not ask GitHub again. The summary is
 * asked again (past the server's cache) when one of the chat's turns ends, since the agent may have just opened
 * the pull request, and on a reconnect.
 */

type Slot<T> = { value: T | undefined; error: string | null; loading: boolean }

const slots = new Map<string, Slot<unknown>>()
const listeners = new Set<() => void>()

function emit() {
  for (const listener of listeners) listener()
}

function load<T>(key: string, fetcher: () => Promise<T>, options: { force?: boolean } = {}) {
  const slot = (slots.get(key) as Slot<T> | undefined) ?? { value: undefined, error: null, loading: false }
  slots.set(key, slot as Slot<unknown>)
  if (slot.loading || (!options.force && (slot.value !== undefined || slot.error))) return
  slot.loading = true
  emit()
  fetcher()
    .then((value) => {
      slot.value = value
      slot.error = null
    })
    .catch((reason: unknown) => {
      slot.error = errorMessage(reason, 'Could not reach GitHub.')
    })
    .finally(() => {
      slot.loading = false
      emit()
    })
}

function useSlot<T>(key: string | null): Slot<T> | undefined {
  const [, setVersion] = useState(0)
  useEffect(() => {
    const listener = () => setVersion((n) => n + 1)
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  }, [])
  return key ? (slots.get(key) as Slot<T> | undefined) : undefined
}

const summaryKey = (sessionId: string) => `summary|${sessionId}`
const detailKey = (sessionId: string, number: number) => `detail|${sessionId}|${number}`
const filesKey = (sessionId: string, number: number) => `files|${sessionId}|${number}`

/** The pull request opened from the chat's branch; null when there is none, undefined until known. */
export function useSessionPullRequest(sessionId: string | null) {
  const key = sessionId ? summaryKey(sessionId) : null
  const slot = useSlot<PullRequestSummary | null>(key)
  useEffect(() => {
    if (sessionId) load(summaryKey(sessionId), () => api.sessionPullRequest(sessionId))
  }, [sessionId])
  useServerEvents((event) => {
    if (!sessionId) return
    const ended = event.type === 'session' && event.session.id === sessionId && event.session.status === 'settled'
    if (ended || event.type === 'hello') {
      load(summaryKey(sessionId), () => api.sessionPullRequest(sessionId, true), { force: true })
    }
  })
  return slot?.value
}

/** Reads the cached summary without asking: the PR page's header before its own request lands. */
export function cachedPullRequest(sessionId: string) {
  return (slots.get(summaryKey(sessionId)) as Slot<PullRequestSummary | null> | undefined)?.value
}

/** Everything the PR page shows except the files, with a `refresh` that asks GitHub again. */
export function usePullRequestDetail(sessionId: string, number: number | null) {
  const key = number ? detailKey(sessionId, number) : null
  const slot = useSlot<PullRequestDetail>(key)
  useEffect(() => {
    if (number) load(detailKey(sessionId, number), () => api.pullRequestDetail(sessionId, number))
  }, [sessionId, number])
  const refresh = useCallback(() => {
    if (!number) return
    load(detailKey(sessionId, number), () => api.pullRequestDetail(sessionId, number, true), { force: true })
    load(filesKey(sessionId, number), () => api.pullRequestFiles(sessionId, number, true), { force: true })
  }, [sessionId, number])
  return {
    detail: slot?.value ?? null,
    error: slot?.value ? null : (slot?.error ?? null),
    loading: Boolean(slot?.loading),
    refresh,
  }
}

/** The pull request's files with their diffs; a large pull request takes a few seconds. */
export function usePullRequestFiles(sessionId: string, number: number | null) {
  const key = number ? filesKey(sessionId, number) : null
  const slot = useSlot<PullRequestFiles>(key)
  useEffect(() => {
    if (number) load(filesKey(sessionId, number), () => api.pullRequestFiles(sessionId, number))
  }, [sessionId, number])
  return { files: slot?.value ?? null, error: slot?.value ? null : (slot?.error ?? null) }
}

/** Tests start from nothing. */
export function resetPullRequestCache() {
  slots.clear()
}
