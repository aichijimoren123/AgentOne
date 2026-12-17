import { GitHubAuthError, type GitHubApi } from './github-api.ts'
import type { GitHubRepo } from './repo.ts'

/**
 * Where the GitHub App is installed, as the account's token sees it (docs/plan/github.md §4.6). A GitHub App's user
 * token reaches a private repository only where the App is installed, so "not installed" is the usual reason a
 * chat's pull request cannot be read, and it can be fixed in one visit to GitHub.
 */

export type Installation = {
  id: number
  /** The account or organization it is installed on. */
  owner: string
  /** GitHub's page for this installation, where repositories are added to it. */
  htmlUrl: string
  /** Every repository of `owner`, or only `repos`. */
  all: boolean
  /** `owner/name`, lowercased, when only some repositories were chosen. */
  repos: Set<string>
}

type RawInstallation = {
  id?: unknown
  html_url?: unknown
  repository_selection?: unknown
  account?: { login?: unknown } | null
}

/** Pages read per installation's repository list (100 each). */
const MAX_PAGES = 10

/**
 * The account's installations, with the repositories of those that chose some. Null when the token cannot list
 * them (a pasted personal token is not a GitHub App's user token): then nothing is said about installing.
 */
export async function readInstallations(api: GitHubApi): Promise<Installation[] | null> {
  let listed: { installations?: RawInstallation[] } | null
  try {
    listed = await api.get<{ installations?: RawInstallation[] }>('/user/installations?per_page=100')
  } catch (error) {
    if (error instanceof GitHubAuthError) throw error
    return null
  }
  if (!listed?.installations) return null
  const installations: Installation[] = []
  for (const raw of listed.installations) {
    if (typeof raw.id !== 'number' || typeof raw.account?.login !== 'string') continue
    const installation: Installation = {
      id: raw.id,
      owner: raw.account.login,
      htmlUrl: typeof raw.html_url === 'string' ? raw.html_url : `https://github.com/settings/installations/${raw.id}`,
      all: raw.repository_selection === 'all',
      repos: new Set(),
    }
    if (!installation.all) {
      for (let page = 1; page <= MAX_PAGES; page++) {
        const body = await api.get<{ repositories?: { full_name?: unknown }[] }>(
          `/user/installations/${raw.id}/repositories?per_page=100&page=${page}`,
        )
        const repos = body?.repositories ?? []
        for (const repo of repos) {
          if (typeof repo.full_name === 'string') installation.repos.add(repo.full_name.toLowerCase())
        }
        if (repos.length < 100) break
      }
    }
    installations.push(installation)
  }
  return installations
}

export type RepoAccess = {
  installed: boolean
  /**
   * Where to fix it: the owner's installation, to add this repository to it; null when the App is not installed on
   * the owner at all (then the App's own install page).
   */
  manageUrl: string | null
}

export function accessOf(installations: Installation[], repo: GitHubRepo): RepoAccess {
  const owner = repo.owner.toLowerCase()
  const name = `${owner}/${repo.name.toLowerCase()}`
  const onOwner = installations.find((item) => item.owner.toLowerCase() === owner)
  if (!onOwner) return { installed: false, manageUrl: null }
  return { installed: onOwner.all || onOwner.repos.has(name), manageUrl: onOwner.htmlUrl }
}
