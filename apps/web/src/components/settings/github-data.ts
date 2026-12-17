import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { resetPullRequestCache } from '@/hooks/use-pull-request'
import type { GitHubAccountStatus, GitHubHostRepo, GitHubStatus } from '@/types'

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

/** The last account answer, shared by every part of Settings → GitHub so a link shows everywhere at once. */
let lastAccount: GitHubAccountStatus | null = null
const accountListeners = new Set<(account: GitHubAccountStatus) => void>()

function setAccount(next: GitHubAccountStatus) {
  lastAccount = next
  for (const listener of accountListeners) listener(next)
}

/**
 * The signed-in account's GitHub link (docs/plan/github.md §4): whether it is connected and whose, connecting with
 * GitHub's device flow, and disconnecting. A change shows in every part of the page and makes every chat look for
 * its pull requests again.
 */
export function useGitHubAccount() {
  const [account, setLocal] = useState<GitHubAccountStatus | null>(lastAccount)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    accountListeners.add(setLocal)
    let live = true
    api.githubAccount().then(
      (next) => live && setAccount(next),
      (reason: unknown) => live && setError(errorMessage(reason, 'Could not read the GitHub account.')),
    )
    return () => {
      live = false
      accountListeners.delete(setLocal)
    }
  }, [])

  const apply = useCallback((next: GitHubAccountStatus) => {
    setAccount(next)
    resetPullRequestCache()
  }, [])

  async function disconnect() {
    apply(await api.unlinkGitHubAccount())
  }

  /**
   * Connect in one tap (docs/plan/github.md §4.2): this window goes to GitHub and comes back to Settings → GitHub,
   * where `takeGitHubReturn` reads what happened. The same window, not a new one: an iOS home-screen app keeps its
   * sign-in that way.
   */
  async function authorize() {
    setError(null)
    try {
      const { url } = await api.authorizeGitHub('#/settings/github')
      browser.assign(url)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not reach GitHub.'))
    }
  }

  return { account, error, apply, disconnect, authorize }
}

/** Leaving the page, in one place so tests can watch it. */
export const browser = { assign: (url: string) => window.location.assign(url) }

/**
 * What the one-tap sign-in came back with (`?github=linked|denied|error&reason=…`), read once and taken out of the
 * address so a reload does not show it again. Null when the page did not just come back from GitHub.
 */
export function takeGitHubReturn(): { result: 'linked' | 'denied' | 'error'; reason: string | null } | null {
  const query = new URLSearchParams(window.location.search)
  const result = query.get('github')
  if (result !== 'linked' && result !== 'denied' && result !== 'error') return null
  const reason = query.get('reason')
  query.delete('github')
  query.delete('reason')
  const rest = query.toString()
  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${rest ? `?${rest}` : ''}${window.location.hash}`,
  )
  return { result, reason }
}

/** The return, read from the address the first time anything asks (idempotent, so StrictMode's double call is fine). */
let pendingReturn: ReturnType<typeof takeGitHubReturn> | undefined

/**
 * Settings → GitHub just came back from GitHub: what to say about it. Linked: nothing to say (the account shows),
 * and every chat looks for its pull requests again.
 */
export function useGitHubReturn() {
  const [back] = useState(() => {
    if (pendingReturn === undefined) {
      pendingReturn = takeGitHubReturn()
      if (pendingReturn?.result === 'linked') resetPullRequestCache()
    }
    return pendingReturn
  })
  return back ? returnMessage(back) : null
}

/** The line Settings → GitHub shows after coming back from GitHub. */
export function returnMessage(back: NonNullable<ReturnType<typeof takeGitHubReturn>>) {
  if (back.result === 'linked') return null
  if (back.result === 'denied') return 'GitHub was not connected: authorization was declined.'
  return back.reason ?? 'GitHub was not connected. Try again.'
}

/** Tests start from nothing. */
export function resetGitHubAccount() {
  lastAccount = null
  pendingReturn = undefined
}

/** How often to ask GitHub whether the code was typed in, in milliseconds. */
export function pollDelay(interval: number) {
  return Math.max(5, interval) * 1000
}

/** The line under the account: how many accounts the App is installed on, or that it needs connecting again. */
export function installationsLabel(account: GitHubAccountStatus) {
  if (account.needsReconnect) return 'GitHub needs you to connect again.'
  if (account.installations === null) return 'Connected'
  if (account.installations === 0) return 'Not installed on any repository yet'
  return `Installed on ${account.installations} ${account.installations === 1 ? 'account' : 'accounts'}`
}

/**
 * Settings → GitHub → Repositories (docs/plan/github.md §4.6): the host's projects' GitHub repositories and whether
 * the account's GitHub App is installed on each. Null without the account's GitHub. Asked again, past the server's
 * cache, when the page becomes visible: someone installing the App on GitHub comes back to this tab.
 */
export function useGitHubRepos(enabled: boolean) {
  const [repos, setRepos] = useState<GitHubHostRepo[] | null>(null)
  useEffect(() => {
    if (!enabled) return
    let live = true
    const load = (fresh: boolean) =>
      api.githubHostRepos(fresh).then(
        (next) => live && setRepos(next),
        () => {},
      )
    void load(false)
    const onVisible = () => {
      if (document.visibilityState === 'visible') void load(true)
    }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      live = false
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [enabled])
  return enabled ? repos : null
}
