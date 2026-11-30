import { afterEach, expect, test } from 'bun:test'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { descendantsFrom, isAlive, listDescendants } from './process-tree.ts'
import { createShellManager, type ShellEvent, type ShellManager, type ShellOptions } from './shells.ts'

const SH = ['/bin/sh']
let managers: ShellManager[] = []
let dirs: string[] = []

afterEach(async () => {
  await Promise.all(managers.map((manager) => manager.dispose()))
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true })
  managers = []
  dirs = []
})

function manager(options: ShellOptions = {}) {
  const made = createShellManager({ command: SH, graceMs: 500, ...options })
  managers.push(made)
  return made
}

function folder() {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'agent-desk-shell-')))
  dirs.push(dir)
  return dir
}

async function until(check: () => boolean | Promise<boolean>, timeoutMs = 5_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    if (await check()) return
    await Bun.sleep(25)
  }
  throw new Error('timed out waiting')
}

/** Watches a shell and collects its output as text. */
function watch(shells: ShellManager, id: string, since = 0) {
  const events: ShellEvent[] = []
  const watcher = shells.attach(id, since, (event) => events.push(event))
  const text = () =>
    Buffer.from(watcher.replay.data, 'base64').toString() +
    events.map((event) => (event.type === 'output' ? Buffer.from(event.data, 'base64').toString() : '')).join('')
  return { ...watcher, events, text }
}

test('descendants are read from ps output, children and grandchildren', () => {
  const ps = ['  1     0', ' 10     1', ' 11    10', ' 12    11', ' 13    10', ' 20     1', 'junk'].join('\n')
  expect(descendantsFrom(ps, 10)).toEqual([11, 13, 12])
  expect(descendantsFrom(ps, 20)).toEqual([])
})

test('a shell starts in the project folder and runs what it is sent', async () => {
  const shells = manager()
  const cwd = folder()
  const shell = shells.open({ projectId: 'p1', cwd, cols: 100, rows: 30 })
  expect(shell).toMatchObject({ projectId: 'p1', cwd, cols: 100, rows: 30, exit: null })
  const watcher = watch(shells, shell.id)
  shells.write(shell.id, 'pwd; echo "done-$((40 + 2))"\n')
  await until(() => watcher.text().includes('done-42'))
  expect(watcher.text()).toContain(cwd)
  expect(shells.list('p1').map((item) => item.id)).toEqual([shell.id])
  expect(shells.list('other')).toEqual([])
  expect(shells.get(shell.id)?.watchers).toBe(1)
})

test('closing a terminal ends the shell and every process it started', async () => {
  const shells = manager()
  const shell = shells.open({ projectId: 'p1', cwd: folder() })
  // A background job, a foreground job, and one that ignores SIGHUP and has to be killed.
  shells.write(shell.id, `sleep 1000 &\nsh -c 'trap "" HUP; exec sleep 1001' &\nsleep 1002\n`)
  let started: number[] = []
  await until(async () => (started = await listDescendants(shell.pid)).length >= 3)

  const events: ShellEvent[] = []
  shells.attach(shell.id, 0, (event) => events.push(event))
  const result = await shells.close(shell.id)

  expect(result.signalled).toBeGreaterThanOrEqual(4)
  expect(result.forced).toBeGreaterThanOrEqual(1)
  expect(isAlive(shell.pid)).toBe(false)
  for (const pid of started) expect(isAlive(pid)).toBe(false)
  expect(events.at(-1)).toEqual({ type: 'closed', id: shell.id })
  expect(shells.get(shell.id)).toBeNull()
  expect(shells.list()).toEqual([])
  expect(() => shells.write(shell.id, 'x')).toThrow('Terminal not found.')
})

test('a browser going away leaves the shell running, and reconnecting replays what it missed', async () => {
  const shells = manager()
  const shell = shells.open({ projectId: 'p1', cwd: folder() })
  const first = watch(shells, shell.id)
  shells.write(shell.id, 'echo one-$((1))\n')
  await until(() => first.text().includes('one-1'))
  const reached = first.replay.offset + Buffer.from(first.text()).length
  first.detach()
  expect(shells.get(shell.id)?.watchers).toBe(0)

  shells.write(shell.id, 'echo two-$((2))\n')
  await until(() => watch(shells, shell.id).text().includes('two-2'))
  expect(isAlive(shell.pid)).toBe(true)

  const again = watch(shells, shell.id, reached)
  expect(again.replay.offset).toBe(reached)
  expect(again.replay.truncated).toBe(false)
  expect(again.text()).toContain('two-2')
  expect(again.text()).not.toContain('one-1')
})

test('output beyond the buffer is dropped and a stale reconnect is told so', async () => {
  const shells = manager({ bufferBytes: 2_000 })
  const shell = shells.open({ projectId: 'p1', cwd: folder() })
  const watcher = watch(shells, shell.id)
  shells.write(shell.id, 'i=0; while [ $i -lt 400 ]; do echo "line $i"; i=$((i+1)); done; echo fin-$((9))\n')
  await until(() => watcher.text().includes('fin-9'))
  await Bun.sleep(50)

  const late = watch(shells, shell.id, 0)
  expect(late.replay.truncated).toBe(true)
  expect(late.replay.offset).toBeGreaterThan(0)
  expect(Buffer.from(late.replay.data, 'base64').length).toBeLessThanOrEqual(2_000)
  expect(late.text()).toContain('fin-9')
})

test('a shell nobody watches is closed after the idle timeout; a watched one is not', async () => {
  const shells = manager({ idleMs: 150 })
  const watched = shells.open({ projectId: 'p1', cwd: folder() })
  const left = shells.open({ projectId: 'p1', cwd: folder() })
  watch(shells, watched.id)
  watch(shells, left.id).detach()

  await until(() => shells.get(left.id) === null)
  await until(() => !isAlive(left.pid))
  await Bun.sleep(200)
  expect(shells.get(watched.id)).not.toBeNull()
  expect(isAlive(watched.pid)).toBe(true)
})

test('a shell that exits by itself stays listed with its exit code until closed', async () => {
  const changes: number[] = []
  const shells = manager({ onChange: () => changes.push(Date.now()) })
  const shell = shells.open({ projectId: 'p1', cwd: folder() })
  const watcher = watch(shells, shell.id)
  shells.write(shell.id, 'exit 3\n')

  await until(() => watcher.events.some((event) => event.type === 'exit'))
  expect(shells.get(shell.id)?.exit).toEqual({ code: 3, signal: null })
  expect(() => shells.write(shell.id, 'echo\n')).toThrow('This terminal has exited.')
  expect(await shells.close(shell.id)).toEqual({ signalled: 0, forced: 0 })
  expect(shells.list()).toEqual([])
  // Opened, exited, closed.
  expect(changes).toHaveLength(3)
})

test('resizing checks the size and stopping the desk ends every shell', async () => {
  const shells = manager()
  const a = shells.open({ projectId: 'p1', cwd: folder() })
  const b = shells.open({ projectId: 'p2', cwd: folder() })
  expect(shells.resize(a.id, 120, 40)).toMatchObject({ cols: 120, rows: 40 })
  expect(() => shells.resize(a.id, 0, 40)).toThrow()
  expect(() => shells.resize(a.id, 120.5, 40)).toThrow()

  await shells.dispose()
  expect(isAlive(a.pid)).toBe(false)
  expect(isAlive(b.pid)).toBe(false)
  expect(() => shells.open({ projectId: 'p1', cwd: folder() })).toThrow('shutting down')
})

test('at most maxShells are open at once', () => {
  const shells = manager({ maxShells: 1 })
  shells.open({ projectId: 'p1', cwd: folder() })
  expect(() => shells.open({ projectId: 'p1', cwd: folder() })).toThrow('at most 1')
})
