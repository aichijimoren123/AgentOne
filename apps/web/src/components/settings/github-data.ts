import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { resetPullRequestCache } from '@/hooks/use-pull-request'
import type { GitHubStatus } from '@/types'

/** Where a GitHub token is made, with the permission the PR page needs already asked for. */
export const NEW_TOKEN_URL =
  'https://github.com/settings/personal-access-tokens/new?name=Agent%20Desk&description=Read%20pull%20requests%20in%20Agent%20Desk&pull_requests=read'

/** The last answer, so a page pushed on top shows it at once instead of a blank frame. */
let lastStatus: GitHubStatus | null = null

/**
 * Settings → GitHub, shared by the desktop section and the phone page: whether this host has a token and whose
 * it is, saving one (GitHub checks it first), and removing it. Either change makes every chat look for its pull
 * request again.
 */
export function useGitHubSettings() {
  const [status, setStatus] = useState<GitHubStatus | null>(lastStatus)
  const [loadError, setLoadError] = useState<string | null>(null)

  const apply = useCallback((next: GitHubStatus) => {
    lastStatus = next
    setStatus(next)
  }, [])

  useEffect(() => {
    let live = true
    api.githubStatus().then(
      (next) => live && apply(next),
      (reason: unknown) => live && setLoadError(errorMessage(reason, 'Could not read the GitHub settings.')),
    )
    return () => {
      live = false
    }
  }, [apply])

  async function save(token: string) {
    const next = await api.saveGitHubToken(token.trim())
    apply(next)
    resetPullRequestCache()
  }

  async function remove() {
    const next = await api.removeGitHubToken()
    apply(next)
    resetPullRequestCache()
  }

  return { status, loadError, save, remove }
}

/** The token field's text and its save, for both layouts. */
export function useTokenForm(save: (token: string) => Promise<void>, onSaved: () => void) {
  const [token, setToken] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function submit() {
    if (!token.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      await save(token)
      setToken('')
      onSaved()
    } catch (reason) {
      setError(errorMessage(reason, 'Could not save the token.'))
    } finally {
      setBusy(false)
    }
  }

  return {
    token,
    setToken: (value: string) => {
      setToken(value)
      setError(null)
    },
    busy,
    error,
    submit,
  }
}

export function sourceLabel(status: GitHubStatus) {
  return status.source === 'env' ? 'From AGENT_DESK_GITHUB_TOKEN on this host' : 'A token saved on this host'
}
