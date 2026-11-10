import { realpathSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve } from 'node:path'

export function validateWorkspace(input: string, dataDir: string) {
  const expanded = input.startsWith('~/') ? join(homedir(), input.slice(2)) : input
  const candidate = isAbsolute(expanded) ? expanded : resolve(expanded)
  let cwd: string
  try {
    const stat = statSync(candidate)
    if (!stat.isDirectory()) return { ok: false as const, error: 'The workspace path is not a directory.' }
    cwd = realpathSync(candidate)
  } catch {
    return { ok: false as const, error: 'The workspace path does not exist on this machine.' }
  }
  const dataRoot = realpathSync(dataDir)
  const rel = relative(dataRoot, cwd)
  if (rel === '' || (!rel.startsWith('..') && !isAbsolute(rel))) {
    return { ok: false as const, error: 'The workspace cannot be the Agent Desk data directory.' }
  }
  return { ok: true as const, cwd }
}
