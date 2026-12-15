import type { Database } from 'bun:sqlite'
import { deleteSetting, getSetting, setSetting } from '../db/database.ts'
import { deskEnv } from '../desk-env.ts'

/**
 * The GitHub token this desk reads pull requests with: one pasted in Settings → GitHub (kept in the desk's
 * database, never sent back to a browser), else `AGENT_DESK_GITHUB_TOKEN` from the desk's environment.
 */

const TOKEN_KEY = 'github.token'
export const GITHUB_TOKEN_ENV = 'AGENT_DESK_GITHUB_TOKEN'

export type TokenSource = 'stored' | 'env'

export function githubToken(db: Database): { token: string; source: TokenSource } | null {
  const stored = getSetting(db, TOKEN_KEY)
  if (stored) return { token: stored, source: 'stored' }
  const env = deskEnv()[GITHUB_TOKEN_ENV]?.trim()
  return env ? { token: env, source: 'env' } : null
}

export function saveGitHubToken(db: Database, token: string) {
  setSetting(db, TOKEN_KEY, token)
}

export function removeGitHubToken(db: Database) {
  deleteSetting(db, TOKEN_KEY)
}
