import { afterEach, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { acquireLease, describeHolder, leaseSocketPath, probeLease, type DeskLease } from './lease.ts'

const roots: string[] = []
const leases: DeskLease[] = []
afterEach(async () => {
  for (const lease of leases.splice(0)) await lease.release()
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

/** Short, so the socket path fits on every platform. */
function tempDir() {
  const root = mkdtempSync(join('/tmp', 'desk-lease-'))
  roots.push(root)
  return root
}

async function take(dataDir: string, name = 'desk', role = 'standalone') {
  const result = await acquireLease({ dataDir, name, role })
  if (result.ok) leases.push(result.lease)
  return result
}

test('the first process takes the lease and a second one is told who holds it', async () => {
  const dataDir = tempDir()
  const first = await take(dataDir)
  expect(first.ok).toBe(true)
  expect(existsSync(join(dataDir, 'desk.sock'))).toBe(true)

  const second = await take(dataDir, 'desk', 'terminal')
  expect(second.ok).toBe(false)
  if (second.ok) return
  expect(second.holder?.pid).toBe(process.pid)
  expect(second.holder?.role).toBe('standalone')
  expect(second.holder?.dataDir).toBe(dataDir)
  expect(describeHolder(second.holder, dataDir, second.socketPath)).toContain(`pid ${process.pid}`)
})

test('a released lease can be taken again', async () => {
  const dataDir = tempDir()
  const first = await take(dataDir)
  if (!first.ok) throw new Error('expected the lease')
  await first.lease.release()
  expect(existsSync(join(dataDir, 'desk.sock'))).toBe(false)
  expect((await take(dataDir)).ok).toBe(true)
})

test('different names in one folder are separate leases', async () => {
  const dataDir = tempDir()
  expect((await take(dataDir, 'desk')).ok).toBe(true)
  expect((await take(dataDir, 'hub', 'hub')).ok).toBe(true)
})

test('a lease held by a process killed with -9 is taken over', async () => {
  const dataDir = tempDir()
  const socketPath = join(dataDir, 'desk.sock')
  const child = Bun.spawn(
    [
      process.execPath,
      '-e',
      `const { acquireLease } = await import(${JSON.stringify(join(import.meta.dir, 'lease.ts'))})
       const result = await acquireLease({ dataDir: ${JSON.stringify(dataDir)}, name: 'desk', role: 'child' })
       console.log(result.ok ? 'held' : 'refused')
       setInterval(() => {}, 1000)`,
    ],
    { stdout: 'pipe', stderr: 'inherit' },
  )
  const reader = child.stdout.getReader()
  const { value } = await reader.read()
  expect(new TextDecoder().decode(value)).toContain('held')
  const busy = await take(dataDir)
  expect(busy.ok).toBe(false)
  if (!busy.ok) expect(busy.holder?.pid).toBe(child.pid)

  child.kill('SIGKILL')
  await child.exited
  // The OS closed the listener; the file stays behind with nobody answering.
  expect(existsSync(socketPath)).toBe(true)
  expect(await probeLease(socketPath)).toBeNull()
  const result = await take(dataDir)
  expect(result.ok).toBe(true)
})

test('a file that is not a socket is never removed', async () => {
  const dataDir = tempDir()
  writeFileSync(join(dataDir, 'desk.sock'), 'mine')
  const result = await take(dataDir)
  expect(result.ok).toBe(false)
  expect(existsSync(join(dataDir, 'desk.sock'))).toBe(true)
})

test('a data folder too deep for a socket path uses a short one in the temp folder', () => {
  const deep = join('/tmp', 'x'.repeat(120))
  const path = leaseSocketPath(deep, 'desk')
  expect(path.startsWith(tmpdir())).toBe(true)
  expect(Buffer.byteLength(path)).toBeLessThanOrEqual(100)
  expect(leaseSocketPath(deep, 'desk')).toBe(path)
  expect(leaseSocketPath('/tmp/short', 'desk')).toBe('/tmp/short/desk.sock')
})
