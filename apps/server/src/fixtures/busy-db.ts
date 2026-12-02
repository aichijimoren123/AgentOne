import type { Database } from 'bun:sqlite'

/**
 * Calls `beforeRun` before every `run` of a statement whose SQL matches `pattern`; it may throw.
 * Everything else is untouched. `restore` puts the database back.
 */
function interceptRuns(db: Database, pattern: RegExp, beforeRun: (args: unknown[]) => void) {
  const query = db.query.bind(db)
  db.query = ((sql: string) => {
    const statement = query(sql)
    if (!pattern.test(sql)) return statement
    return new Proxy(statement, {
      get(target, key) {
        const value = Reflect.get(target, key, target)
        if (typeof value !== 'function') return value
        if (key !== 'run') return value.bind(target)
        return (...args: unknown[]) => {
          beforeRun(args)
          return value.apply(target, args)
        }
      },
    })
  }) as Database['query']
  return () => {
    db.query = query
  }
}

/**
 * Makes statements whose SQL matches `pattern` (and whose arguments pass `when`) fail the way they
 * do when another process holds the write lock (`SQLITE_BUSY`, "database is locked"), the next
 * `times` times they run. Says how many failed, and stops on `restore`.
 */
export function failWrites(
  db: Database,
  pattern: RegExp,
  { times = Number.POSITIVE_INFINITY, when = () => true }: { times?: number; when?: (args: unknown[]) => boolean } = {},
) {
  let failed = 0
  const restore = interceptRuns(db, pattern, (args) => {
    if (failed >= times || !when(args)) return
    failed++
    throw Object.assign(new Error('database is locked'), { code: 'SQLITE_BUSY', errno: 5 })
  })
  return {
    get failed() {
      return failed
    },
    restore,
  }
}

/** Counts how many times statements whose SQL matches `pattern` run, until `restore`. */
export function countWrites(db: Database, pattern: RegExp) {
  let runs = 0
  const restore = interceptRuns(db, pattern, () => {
    runs++
  })
  return {
    get runs() {
      return runs
    },
    restore,
  }
}
