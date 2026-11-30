/**
 * Finding and ending everything a shell started. A shell with job control puts each job in its own
 * process group, so signalling the shell's group alone misses `sleep 100 &`; the tree is read from
 * `ps` (macOS and Linux) and every process in it is signalled too.
 */

/** Parses `ps -axo pid=,ppid=` into the descendants of `root`, parents before children. */
export function descendantsFrom(psOutput: string, root: number) {
  const children = new Map<number, number[]>()
  for (const line of psOutput.split('\n')) {
    const [pid, ppid] = line.trim().split(/\s+/).map(Number)
    if (!Number.isInteger(pid) || !Number.isInteger(ppid) || pid <= 0) continue
    const list = children.get(ppid)
    if (list) list.push(pid)
    else children.set(ppid, [pid])
  }
  const found: number[] = []
  const seen = new Set([root])
  const queue = [root]
  while (queue.length > 0) {
    for (const child of children.get(queue.shift() as number) ?? []) {
      if (seen.has(child)) continue
      seen.add(child)
      found.push(child)
      queue.push(child)
    }
  }
  return found
}

export async function listDescendants(root: number) {
  const ps = Bun.spawn(['ps', '-axo', 'pid=,ppid='], { stdout: 'pipe', stderr: 'ignore' })
  const output = await new Response(ps.stdout).text()
  await ps.exited
  return descendantsFrom(output, root)
}

export function listDescendantsSync(root: number) {
  const ps = Bun.spawnSync(['ps', '-axo', 'pid=,ppid='], { stdout: 'pipe', stderr: 'ignore' })
  return descendantsFrom(ps.stdout.toString(), root)
}

/** True while `pid` exists (a process owned by someone else counts). */
export function isAlive(pid: number) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === 'EPERM'
  }
}

function signal(pid: number, name: NodeJS.Signals) {
  try {
    process.kill(pid, name)
  } catch {
    // Already gone.
  }
}

export type KillResult = {
  /** Processes asked to hang up: the shell and what it started. */
  signalled: number
  /** Of those, the ones still running after the grace period and killed outright. */
  forced: number
}

/**
 * Ends a shell and every process under it: SIGHUP to the shell's group and to each descendant (the
 * same thing closing a terminal window sends), then SIGKILL to whatever is left after `graceMs`.
 * `leader` is the shell, which leads its own session and process group.
 */
export async function killTree(leader: number, graceMs: number): Promise<KillResult> {
  const pids = [leader, ...(await listDescendants(leader))]
  signal(-leader, 'SIGHUP')
  for (const pid of pids) signal(pid, 'SIGHUP')
  // A stopped job (Ctrl-Z) only acts on SIGHUP once it runs again.
  for (const pid of pids) signal(pid, 'SIGCONT')

  const deadline = Date.now() + graceMs
  while (Date.now() < deadline && pids.some(isAlive)) await Bun.sleep(25)

  const survivors = pids.filter(isAlive)
  if (survivors.length > 0) {
    signal(-leader, 'SIGKILL')
    for (const pid of survivors) signal(pid, 'SIGKILL')
    // Gone once reaped, which takes a moment for orphans.
    const reaped = Date.now() + 1_000
    while (Date.now() < reaped && survivors.some(isAlive)) await Bun.sleep(10)
  }
  return { signalled: pids.length, forced: survivors.length }
}

/** For process exit, when nothing can be awaited: SIGKILL the shell's group and every descendant. */
export function killTreeNow(leader: number) {
  const pids = [leader, ...listDescendantsSync(leader)]
  signal(-leader, 'SIGKILL')
  for (const pid of pids) signal(pid, 'SIGKILL')
}
