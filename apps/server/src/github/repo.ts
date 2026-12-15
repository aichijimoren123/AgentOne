import { expandHome } from '../projects/folders.ts'

/** A repository on github.com. */
export type GitHubRepo = { owner: string; name: string }

/**
 * Where a folder's pull requests live: its `origin` on github.com, and `upstream` too when there is one (a
 * fork's pull requests are opened there, from `origin`'s owner). Null when no remote is on GitHub.
 */
export type RepoRemotes = { origin: GitHubRepo; upstream: GitHubRepo | null }

export async function readRemotes(cwd: string): Promise<RepoRemotes | null> {
  const [origin, upstream] = await Promise.all([remoteUrl(cwd, 'origin'), remoteUrl(cwd, 'upstream')])
  const originRepo = origin ? parseGitHubRemote(origin) : null
  const upstreamRepo = upstream ? parseGitHubRemote(upstream) : null
  if (!originRepo) return upstreamRepo ? { origin: upstreamRepo, upstream: null } : null
  const sameRepo =
    upstreamRepo &&
    upstreamRepo.owner.toLowerCase() === originRepo.owner.toLowerCase() &&
    upstreamRepo.name.toLowerCase() === originRepo.name.toLowerCase()
  return { origin: originRepo, upstream: sameRepo ? null : upstreamRepo }
}

/**
 * `git@github.com:owner/repo.git`, `https://github.com/owner/repo`, `ssh://git@github.com/owner/repo.git`, with
 * or without a user or token in the URL. Anything not on github.com is null.
 */
export function parseGitHubRemote(url: string): GitHubRepo | null {
  const value = url.trim()
  const scp = /^[\w.-]+@github\.com:([\w.-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(value)
  if (scp) return { owner: scp[1], name: scp[2] }
  try {
    const parsed = new URL(value)
    if (parsed.hostname.toLowerCase() !== 'github.com' && parsed.hostname.toLowerCase() !== 'www.github.com') {
      return null
    }
    const [owner, name] = parsed.pathname.replace(/^\/+/, '').replace(/\/+$/, '').split('/')
    if (!owner || !name) return null
    return { owner, name: name.replace(/\.git$/i, '') }
  } catch {
    return null
  }
}

async function remoteUrl(cwd: string, remote: string): Promise<string | null> {
  try {
    const child = Bun.spawn(['git', 'remote', 'get-url', remote], {
      cwd: expandHome(cwd),
      stdout: 'pipe',
      stderr: 'ignore',
      timeout: 5_000,
    })
    const [text, code] = await Promise.all([new Response(child.stdout).text(), child.exited])
    return code === 0 ? text.trim() || null : null
  } catch {
    return null
  }
}
