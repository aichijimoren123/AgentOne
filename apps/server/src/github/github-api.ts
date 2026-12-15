/**
 * GitHub's REST API, called with `fetch` and a token (docs/plan/desk-gaps.md D18). No `gh`, no SDK: a few
 * read-only endpoints, JSON in and out, and the `Link` header for pages.
 */

export const GITHUB_API = 'https://api.github.com'

/** Requests at once when reading many pages of one list. */
const PAGE_CONCURRENCY = 6
const TIMEOUT_MS = 20_000

/** The token is missing, refused, or lacks access: GitHub needs to be connected (again) in Settings. */
export class GitHubAuthError extends Error {}

/** Any other failure, with the status GitHub answered (0 when it could not be reached). */
export class GitHubError extends Error {
  readonly status: number
  constructor(message: string, status: number) {
    super(message)
    this.status = status
  }
}

export type GitHubFetch = (input: string, init?: RequestInit) => Promise<Response>

export type GitHubApi = {
  /** One JSON answer; null for a 404. */
  get<T>(path: string): Promise<T | null>
  /** Every page of a list (up to `maxPages`), fetched in parallel once the first page names the last. */
  list<T>(path: string, maxPages: number): Promise<{ items: T[]; complete: boolean }>
  /** The first answer's response headers, for `x-oauth-scopes` and the like. */
  head(path: string): Promise<{ data: unknown; headers: Headers }>
}

export function createGitHubApi(token: string, fetcher: GitHubFetch = fetch, base = GITHUB_API): GitHubApi {
  async function send(path: string) {
    const url = path.startsWith('http') ? path : `${base}${path}`
    let response: Response
    try {
      response = await fetcher(url, {
        headers: {
          accept: 'application/vnd.github+json',
          authorization: `Bearer ${token}`,
          'x-github-api-version': '2022-11-28',
          'user-agent': 'agent-desk',
        },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      })
    } catch (error) {
      throw new GitHubError(`Could not reach GitHub: ${error instanceof Error ? error.message : error}`, 0)
    }
    return response
  }

  async function check(response: Response) {
    if (response.ok) return
    const body = (await response.json().catch(() => null)) as { message?: string } | null
    const message = body?.message ?? response.statusText
    if (response.status === 401)
      throw new GitHubAuthError('GitHub refused the token. Connect GitHub again in Settings.')
    if (response.status === 403 && response.headers.get('x-ratelimit-remaining') === '0') {
      const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000
      const minutes = Number.isFinite(reset) ? Math.max(1, Math.ceil((reset - Date.now()) / 60_000)) : null
      throw new GitHubError(
        `GitHub's rate limit is used up${minutes ? `; it resets in ${minutes} min` : ''}.`,
        response.status,
      )
    }
    throw new GitHubError(`GitHub: ${message}`, response.status)
  }

  return {
    async get<T>(path: string) {
      const response = await send(path)
      if (response.status === 404) return null
      await check(response)
      return (await response.json()) as T
    },

    async head(path: string) {
      const response = await send(path)
      await check(response)
      return { data: await response.json(), headers: response.headers }
    },

    async list<T>(path: string, maxPages: number) {
      const first = await send(path)
      if (first.status === 404) return { items: [], complete: true }
      await check(first)
      const items = [...((await first.json()) as T[])]
      const last = lastPage(first.headers.get('link'))
      if (!last || last < 2) return { items, complete: true }
      const pages = Array.from({ length: Math.min(last, maxPages) - 1 }, (_, index) => index + 2)
      const results: T[][] = Array.from({ length: pages.length }, () => [])
      let next = 0
      async function worker() {
        while (next < pages.length) {
          const at = next++
          const response = await send(withPage(path, pages[at]))
          await check(response)
          results[at] = (await response.json()) as T[]
        }
      }
      await Promise.all(Array.from({ length: Math.min(PAGE_CONCURRENCY, pages.length) }, worker))
      for (const page of results) items.push(...page)
      return { items, complete: last <= maxPages }
    },
  }
}

/** `<…&page=7>; rel="last"` → 7. */
export function lastPage(link: string | null) {
  const match = link?.match(/<([^>]+)>;\s*rel="last"/)
  if (!match) return null
  const page = Number(new URL(match[1]).searchParams.get('page'))
  return Number.isInteger(page) && page > 0 ? page : null
}

function withPage(path: string, page: number) {
  return `${path}${path.includes('?') ? '&' : '?'}page=${page}`
}
