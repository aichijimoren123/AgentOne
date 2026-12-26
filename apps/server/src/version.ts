import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import pkg from '../package.json' with { type: 'json' }

const serverRoot = join(dirname(fileURLToPath(import.meta.url)), '..')
const RELEASE_TAG = /^v[0-9]/

/** `apps/server/package.json`'s version, used when git cannot name a release tag. */
export function packageFallbackVersion(): string {
  return pkg.version
}

/** Strip the leading `v` from a `v[0-9]*` tag; otherwise null. */
export function versionFromTag(tag: string): string | null {
  const trimmed = tag.trim()
  if (!RELEASE_TAG.test(trimmed)) return null
  return trimmed.slice(1)
}

/**
 * The desk's version: the latest reachable `v[0-9]*` git tag with the leading `v` removed,
 * or `apps/server/package.json` when git is missing, this is not a repo, or no such tag exists.
 * Never throws.
 */
export function resolveVersion(cwd = serverRoot, fallback = pkg.version): string {
  try {
    const result = spawnSync('git', ['describe', '--tags', '--abbrev=0', '--match', 'v[0-9]*'], {
      cwd,
      encoding: 'utf8',
      timeout: 2000,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    if (result.status === 0) {
      const version = versionFromTag(result.stdout ?? '')
      if (version) return version
    }
  } catch {
    // git unavailable, timed out, or not a repository
  }
  return fallback
}

/** Resolved once at import so `/api/health` does not spawn git on every request. */
export const VERSION: string = resolveVersion()
