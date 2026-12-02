/**
 * SQLite refused for now, not for good: another connection held the write lock. Trying again later
 * can succeed, so this is no reason to give anything up (pause a schedule, fail a task).
 */
export function isBusyError(error: unknown) {
  const code = (error as { code?: unknown } | null)?.code
  return typeof code === 'string' && (code.startsWith('SQLITE_BUSY') || code.startsWith('SQLITE_LOCKED'))
}
