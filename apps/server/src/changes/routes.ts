import type { Context } from 'hono'
import { piSyncedRecently, syncSessionFromPiFile } from '../chat/pi-session-sync.ts'
import { locateRoot, type ChatRoot } from '../chat/session-root.ts'
import { getSession } from '../chat/session-store.ts'
import type { App, AppEnv, Services } from '../http/context.ts'
import { expandHome } from '../projects/folders.ts'
import {
  CHANGE_MODES,
  ChangesError,
  changesPatchAsync,
  listChangesAsync,
  readChangedFileAsync,
  repoRelative,
  repoRootAsync,
  type BranchBase,
  type ChangeList,
  type ChangeMode,
} from './git-changes.ts'
import { listTurnRollup } from './turn-rollup.ts'
import { turnChanges, type TurnFiles } from './turns.ts'

/**
 * The Changes tab: a project's uncommitted git changes in several cuts, and what each turn of a chat
 * wrote. Read-only. See docs/plan/changes.md.
 */
export function mountChangeRoutes(app: App, { db, piSync }: Services) {
  function modeOf(value: string | undefined): ChangeMode | 'turn' | null {
    if (!value) return 'uncommitted'
    if (value === 'turn') return 'turn'
    return (CHANGE_MODES as readonly string[]).includes(value) ? (value as ChangeMode) : null
  }

  /**
   * Turns that wrote files, for the Changes panel. Git classifies which paths it can diff.
   * The transcript card does not call this.
   */
  async function turnsOf(sessionId: string, workspacePath: string): Promise<TurnFiles[]> {
    if (!piSyncedRecently(sessionId)) syncSessionFromPiFile(piSync, sessionId)
    const root = await repoRootAsync(workspacePath)
    const cwd = expandHome(workspacePath)
    const turns: TurnFiles[] = []
    for (const turn of listTurnRollup(db, sessionId, workspacePath)) {
      const paths: string[] = []
      const outside: string[] = []
      for (const file of turn.files) {
        const inside = root ? repoRelative(root, cwd, file.path) : null
        if (inside) {
          if (!paths.includes(inside)) paths.push(inside)
        } else if (!outside.includes(file.path)) outside.push(file.path)
      }
      if (paths.length > 0 || outside.length > 0) {
        turns.push({ id: turn.id, prompt: turn.prompt, createdAt: turn.createdAt, paths, outside })
      }
    }
    return turns
  }

  /**
   * The project and the folder a request reads: the project folder, or the folder of the chat that
   * `session` names. A chat of another project is a 404 (docs/plan/lody-m2.md §3.1).
   */
  function target(c: Context<AppEnv>) {
    return locateRoot(db, c.req.param('id') ?? '', c.req.query('session'))
  }

  /**
   * What `branch` mode compares with for a chat in its own worktree: the commit it started from on the
   * branch it started from (docs/plan/lody-m2.md §3.3). Undefined otherwise, and git's guess stands.
   */
  function baseOf(located: ChatRoot): BranchBase | undefined {
    const worktree = located.session?.worktree
    if (!worktree) return undefined
    return { commit: worktree.baseCommit, label: worktree.baseRef ?? worktree.baseCommit.slice(0, 7) }
  }

  /** The chat turn a `turn`-mode request names (`turn=last` by default), or a 404 response. */
  async function requestedTurn(c: Context<AppEnv>, located: ChatRoot) {
    const session = located.session
    if (!session) return { error: c.json({ error: 'Chat not found in this project.' }, 404) }
    const turns = await turnsOf(session.id, session.workspacePath)
    const wanted = c.req.query('turn') || 'last'
    return { turn: wanted === 'last' ? turns.at(-1) : turns.find((item) => item.id === wanted) }
  }

  function fail(c: Context<AppEnv>, error: unknown) {
    if (error instanceof ChangesError) return c.json({ error: error.message }, error.status)
    throw error
  }

  app.get('/api/projects/:id/changes', async (c) => {
    const located = target(c)
    if (!located) return c.json({ error: 'Project or chat not found.' }, 404)
    const { root } = located
    const mode = modeOf(c.req.query('mode'))
    if (!mode) return c.json({ error: `Use one of: ${[...CHANGE_MODES, 'turn'].join(', ')}.` }, 400)
    if (mode !== 'turn') return c.json(await listChangesAsync(root, mode, { base: baseOf(located) }))

    const { turn, error } = await requestedTurn(c, located)
    if (error) return error
    // Only the turn's files are counted: the rest of the repository is not read.
    const all = await listChangesAsync(root, 'uncommitted', { paths: turn?.paths ?? [] })
    if (!turn) return c.json({ ...narrow(all, []), turn: null })
    const [changes] = turnChanges([turn], all)
    return c.json({ ...narrow(all, turn.paths), turn: changes })
  })

  /** The diff text the Changes tab renders, for the same cut as the list. */
  app.get('/api/projects/:id/changes/patch', async (c) => {
    const located = target(c)
    if (!located) return c.json({ error: 'Project or chat not found.' }, 404)
    const { root } = located
    const mode = modeOf(c.req.query('mode'))
    if (!mode) return c.json({ error: 'Unknown mode.' }, 400)
    const ignoreWhitespace = c.req.query('ignoreWhitespace') === '1'
    if (mode !== 'turn') {
      return c.json(
        (await changesPatchAsync(root, mode, { ignoreWhitespace, base: baseOf(located) })) ?? {
          patch: '',
          truncated: false,
        },
      )
    }
    const { turn, error } = await requestedTurn(c, located)
    if (error) return error
    // A renamed file is asked for under both names, so the rename shows whole.
    const paths = new Set(turn?.paths ?? [])
    const all = await listChangesAsync(root, 'uncommitted', { paths: [...paths] })
    if (all.git) for (const file of all.files) if (file.oldPath && paths.has(file.oldPath)) paths.add(file.path)
    const patch = await changesPatchAsync(root, 'uncommitted', { paths: [...paths], ignoreWhitespace })
    return c.json(patch ?? { patch: '', truncated: false })
  })

  app.get('/api/projects/:id/changes/file', async (c) => {
    const located = target(c)
    if (!located) return c.json({ error: 'Project or chat not found.' }, 404)
    const mode = modeOf(c.req.query('mode'))
    if (!mode) return c.json({ error: 'Unknown mode.' }, 400)
    const path = c.req.query('path') ?? ''
    if (!path || path.length > 1000) return c.json({ error: 'Give a file path.' }, 400)
    try {
      const oldPath = c.req.query('oldPath') || undefined
      return c.json(
        await readChangedFileAsync(located.root, mode === 'turn' ? 'uncommitted' : mode, path, oldPath, {
          base: baseOf(located),
        }),
      )
    } catch (error) {
      return fail(c, error)
    }
  })

  /** Filenames each turn wrote. No git: the Changes panel loads the diff when a card is opened. */
  app.get('/api/sessions/:id/turn-changes', (c) => {
    const session = getSession(db, c.req.param('id'))
    if (!session) return c.json({ error: 'Chat not found.' }, 404)
    if (!piSyncedRecently(session.id)) syncSessionFromPiFile(piSync, session.id)
    return c.json({ turns: listTurnRollup(db, session.id, session.workspacePath) })
  })
}

/** The list cut down to `paths` (and files renamed from them), totals recounted. */
function narrow(list: ChangeList, paths: string[]): ChangeList {
  if (!list.git) return list
  const wanted = new Set(paths)
  const files = list.files.filter((file) => wanted.has(file.path) || (file.oldPath && wanted.has(file.oldPath)))
  return {
    ...list,
    files,
    additions: files.reduce((sum, file) => sum + file.additions, 0),
    deletions: files.reduce((sum, file) => sum + file.deletions, 0),
    truncated: false,
  }
}
