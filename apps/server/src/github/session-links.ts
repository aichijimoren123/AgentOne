import type { Database } from 'bun:sqlite'

/**
 * Which pull requests belong to a chat (docs/plan/github.md): the ones it created, and the ones opened from a
 * branch it pushed, read from its transcript; plus any linked by hand. A chat's folder may be back on `main` by
 * the time someone looks, so the branch checked out now is not enough.
 *
 * Detection is strict on purpose. A PR URL anywhere in a tool's output (a `gh pr list`, a `grep` through this very
 * database) is not a PR the chat made. What counts:
 * - **created**: a command that runs `gh pr create`, whose output has the PR's URL alone on a line (how `gh`
 *   prints it, also when the PR already existed);
 * - **pushed**: a command that runs `git push`, whose output has GitHub's `remote: … /pull/new/<branch>` line. A
 *   PR opened later from that branch, by anyone, is the chat's too; it is found by head branch when read.
 */

export type LinkSource = 'created' | 'pushed' | 'branch' | 'manual'

export type SessionLink = {
  /** `owner/name`. */
  repo: string
  /** Null for a pushed branch with no pull request found yet. */
  number: number | null
  head: string | null
  source: LinkSource
  createdAt: number
}

type LinkRow = {
  repo: string
  number: number | null
  head: string | null
  source: LinkSource
  hidden: number
  created_at: number
}

const PR_LINE = /^\s*https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)\s*$/gm
const PUSH_LINE = /^remote:\s+https:\/\/github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/new\/(\S+?)\s*$/gm
const GH_PR_CREATE = /\bgh\s+pr\s+create\b/
const GIT_PUSH = /\bgit\s+(?:-C\s+\S+\s+)?push\b/

export type Found = { repo: string; number: number | null; head: string | null; source: 'created' | 'pushed' }

/** What one tool call says about pull requests: the command it ran, and what it printed. */
export function findInToolCall(input: string | null, output: string): Found[] {
  const command = commandOf(input)
  if (!command) return []
  const found: Found[] = []
  if (GH_PR_CREATE.test(command)) {
    for (const match of output.matchAll(PR_LINE)) {
      found.push({ repo: `${match[1]}/${match[2]}`, number: Number(match[3]), head: null, source: 'created' })
    }
  }
  if (GIT_PUSH.test(command)) {
    for (const match of output.matchAll(PUSH_LINE)) {
      found.push({ repo: `${match[1]}/${match[2]}`, number: null, head: match[3], source: 'pushed' })
    }
  }
  return found
}

/** A bash tool's input is `{"command": "…"}`; other tools that run commands may name it differently. */
function commandOf(input: string | null) {
  if (!input) return null
  try {
    const parsed = JSON.parse(input) as Record<string, unknown>
    const command = parsed.command ?? parsed.cmd ?? parsed.script
    return typeof command === 'string' ? command : null
  } catch {
    return null
  }
}

/**
 * Reads the chat's transcript for pull requests it made or branches it pushed, and records any not seen before.
 * Idempotent: a link already recorded (or hidden by hand) stays as it is. Only tool rows that mention a PR URL are
 * read, so it stays cheap enough to run on every look.
 */
export function scanSession(db: Database, sessionId: string) {
  const rows = db
    .query<{ id: string; tool_input: string | null; content: string; created_at: number }, [string]>(
      `SELECT id, tool_input, content, created_at FROM messages
       WHERE session_id = ? AND role = 'tool' AND content LIKE '%github.com/%/pull/%'
       ORDER BY display_order ASC, item_order ASC, rowid ASC`,
    )
    .all(sessionId)
  const insertNumber = db.query(
    `INSERT OR IGNORE INTO session_pull_requests (session_id, repo, number, head, source, message_id, created_at)
     VALUES (?, ?, ?, NULL, ?, ?, ?)`,
  )
  // A branch is recorded once, whatever became of it since (resolved to a number, or set aside).
  const insertHead = db.query(
    `INSERT INTO session_pull_requests (session_id, repo, number, head, source, message_id, created_at)
     SELECT ?1, ?2, NULL, ?3, 'pushed', ?4, ?5
     WHERE NOT EXISTS (SELECT 1 FROM session_pull_requests WHERE session_id = ?1 AND repo = ?2 AND head = ?3)`,
  )
  db.transaction(() => {
    for (const row of rows) {
      for (const found of findInToolCall(row.tool_input, row.content)) {
        // When the command ran, so links keep the transcript's order among themselves and with those added by hand.
        const at = row.created_at
        if (found.number !== null) insertNumber.run(sessionId, found.repo, found.number, found.source, row.id, at)
        else if (found.head) insertHead.run(sessionId, found.repo, found.head, row.id, at)
      }
    }
  })()
}

/** The chat's links, oldest first, without the ones removed by hand. */
export function listSessionLinks(db: Database, sessionId: string): SessionLink[] {
  return db
    .query<LinkRow, [string]>(
      `SELECT repo, number, head, source, hidden, created_at FROM session_pull_requests
       WHERE session_id = ? AND hidden = 0 ORDER BY created_at ASC, rowid ASC`,
    )
    .all(sessionId)
    .map((row) => ({
      repo: row.repo,
      number: row.number,
      head: row.head,
      source: row.source,
      createdAt: row.created_at,
    }))
}

/** A pushed branch turned out to have a pull request: record its number, keeping the branch it came from. */
export function resolvePushedBranch(db: Database, sessionId: string, repo: string, head: string, number: number) {
  db.transaction(() => {
    const existing = db
      .query<{ hidden: number }, [string, string, number]>(
        'SELECT hidden FROM session_pull_requests WHERE session_id = ? AND repo = ? AND number = ?',
      )
      .get(sessionId, repo, number)
    if (existing) {
      // Already linked by number (created here too): the branch row is set aside, not deleted, so a later scan
      // knows the branch and does not record it again.
      db.query(
        'UPDATE session_pull_requests SET hidden = 1 WHERE session_id = ? AND repo = ? AND head = ? AND number IS NULL',
      ).run(sessionId, repo, head)
      return
    }
    db.query(
      'UPDATE session_pull_requests SET number = ? WHERE session_id = ? AND repo = ? AND head = ? AND number IS NULL',
    ).run(number, sessionId, repo, head)
  })()
}

/**
 * The chat's checked-out branch has a pull request: record it, so it stays the chat's after the folder moves on
 * (back to `main`, say). Nothing changes when it is already linked or was removed by hand.
 */
export function recordBranchPullRequest(
  db: Database,
  sessionId: string,
  repo: string,
  number: number,
  head: string,
  now = Date.now(),
) {
  db.query(
    `INSERT OR IGNORE INTO session_pull_requests (session_id, repo, number, head, source, message_id, created_at)
     VALUES (?, ?, ?, ?, 'branch', NULL, ?)`,
  ).run(sessionId, repo, number, head, now)
}

/** Links a pull request by hand (a URL or number pasted in), or shows one that was removed again. */
export function linkPullRequest(db: Database, sessionId: string, repo: string, number: number, now = Date.now()) {
  const updated = db
    .query('UPDATE session_pull_requests SET hidden = 0 WHERE session_id = ? AND repo = ? AND number = ?')
    .run(sessionId, repo, number)
  if (updated.changes > 0) return
  db.query(
    `INSERT INTO session_pull_requests (session_id, repo, number, head, source, message_id, created_at)
     VALUES (?, ?, ?, NULL, 'manual', NULL, ?)`,
  ).run(sessionId, repo, number, now)
}

/**
 * Removes a pull request from the chat. Kept as hidden, so the next scan of the transcript does not bring it back.
 * A pushed branch's row goes the same way, so its PR is not found again by branch.
 */
export function unlinkPullRequest(db: Database, sessionId: string, repo: string, number: number) {
  const updated = db
    .query('UPDATE session_pull_requests SET hidden = 1 WHERE session_id = ? AND repo = ? AND number = ?')
    .run(sessionId, repo, number)
  if (updated.changes > 0) return
  // Shown only because the chat's branch has it (not recorded yet): record it as removed.
  db.query(
    `INSERT INTO session_pull_requests (session_id, repo, number, head, source, message_id, hidden, created_at)
     VALUES (?, ?, ?, NULL, 'manual', NULL, 1, ?)`,
  ).run(sessionId, repo, number, Date.now())
}

/** Pull requests removed from the chat by hand, so the branch lookup does not show them again. */
export function hiddenNumbers(db: Database, sessionId: string): Set<string> {
  return new Set(
    db
      .query<{ repo: string; number: number }, [string]>(
        'SELECT repo, number FROM session_pull_requests WHERE session_id = ? AND hidden = 1 AND number IS NOT NULL',
      )
      .all(sessionId)
      .map((row) => `${row.repo.toLowerCase()}#${row.number}`),
  )
}

/** `https://github.com/o/r/pull/12`, `o/r#12`, or `#12` / `12` (in `fallbackRepo`). */
export function parsePullRequestRef(
  text: string,
  fallbackRepo: string | null,
): { repo: string; number: number } | null {
  const value = text.trim()
  const url = /^https?:\/\/(?:www\.)?github\.com\/([\w.-]+)\/([\w.-]+)\/pull\/(\d+)(?:[/?#].*)?$/i.exec(value)
  if (url) return { repo: `${url[1]}/${url[2]}`, number: Number(url[3]) }
  const short = /^([\w.-]+)\/([\w.-]+)#(\d+)$/.exec(value)
  if (short) return { repo: `${short[1]}/${short[2]}`, number: Number(short[3]) }
  const bare = /^#?(\d+)$/.exec(value)
  if (bare && fallbackRepo) return { repo: fallbackRepo, number: Number(bare[1]) }
  return null
}
