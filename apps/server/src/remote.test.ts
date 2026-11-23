import { afterEach, beforeEach, expect, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  controlSocketDir,
  isValidHost,
  localTransport,
  readRemoteAgentsFile,
  remoteBashOps,
  remoteEditOps,
  remoteFindOps,
  remoteGrep,
  remoteLsOps,
  remoteReadOps,
  remoteWriteOps,
  resolveRemoteFolder,
  shq,
  sshArgs,
  sshTransport,
} from './remote.ts'

let dir: string
const host = localTransport('devbox')

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'agent-desk-remote-')))
  mkdirSync(join(dir, 'src', 'deep'), { recursive: true })
  mkdirSync(join(dir, 'node_modules', 'pkg'), { recursive: true })
  writeFileSync(join(dir, 'src', 'a.ts'), 'export const one = 1\nconst TWO = 2\n')
  writeFileSync(join(dir, 'src', 'deep', 'b.ts'), 'export const one = "deep"\n')
  writeFileSync(join(dir, 'node_modules', 'pkg', 'index.ts'), 'export const one = "vendored"\n')
  writeFileSync(join(dir, "it's a note.md"), 'quote me\n')
})

afterEach(() => {
  rmSync(dir, { recursive: true, force: true })
})

test('host names that ssh could read as options are rejected', () => {
  expect(isValidHost('devbox')).toBe(true)
  expect(isValidHost('me@build-01.example.com')).toBe(true)
  expect(isValidHost('-oProxyCommand=touch /tmp/x')).toBe(false)
  expect(isValidHost('dev box')).toBe(false)
  expect(isValidHost('dev;rm')).toBe(false)
  expect(isValidHost('')).toBe(false)
})

test('quoting survives spaces, quotes, and shell syntax', async () => {
  const nasty = `it's $(echo pwned) "and" \`this\`; done`
  const result = await host.run(`printf %s ${shq(nasty)}`)
  expect(result.stdout.toString()).toBe(nasty)
})

test('a remote folder resolves to its canonical path, and a missing one says so', async () => {
  expect(await resolveRemoteFolder(host, join(dir, 'src', '..'))).toBe(dir)
  await expect(resolveRemoteFolder(host, join(dir, 'missing'))).rejects.toThrow(
    /There is no folder at .*missing on devbox/,
  )
})

test('read, write, and edit operations go through the transport', async () => {
  const read = remoteReadOps(host)
  const file = join(dir, "it's a note.md")
  expect((await read.readFile(file)).toString()).toBe('quote me\n')
  await read.access(file)
  await expect(read.access(join(dir, 'nope.txt'))).rejects.toThrow()
  expect(await read.detectImageMimeType?.(join(dir, 'shot.PNG'))).toBe('image/png')
  expect(await read.detectImageMimeType?.(file)).toBeNull()

  const write = remoteWriteOps(host)
  await write.mkdir(join(dir, 'new', 'nested'))
  const content = `line with 'quotes' and $HOME\n${'x'.repeat(200_000)}\n`
  await write.writeFile(join(dir, 'new', 'nested', 'big.txt'), content)
  expect(readFileSync(join(dir, 'new', 'nested', 'big.txt'), 'utf8')).toBe(content)

  const edit = remoteEditOps(host)
  await edit.access(file)
  await edit.writeFile(file, 'edited\n')
  expect((await edit.readFile(file)).toString()).toBe('edited\n')
})

test('ls lists a folder once and answers directory checks from it', async () => {
  const ops = remoteLsOps(host)
  expect(await ops.exists(dir)).toBe(true)
  expect(await ops.exists(join(dir, 'missing'))).toBe(false)
  expect((await ops.stat(dir)).isDirectory()).toBe(true)
  const names = await ops.readdir(dir)
  expect(names.sort()).toEqual(["it's a note.md", 'node_modules', 'src'])
  expect((await ops.stat(join(dir, 'src'))).isDirectory()).toBe(true)
  expect((await ops.stat(join(dir, "it's a note.md"))).isDirectory()).toBe(false)
  await expect(Promise.resolve(ops.stat(join(dir, 'missing')))).rejects.toThrow()
})

test('find matches names at any depth, paths with a slash, and skips node_modules', async () => {
  const ops = remoteFindOps(host)
  const options = { ignore: ['**/node_modules/**', '**/.git/**'], limit: 10 }
  const byName = (await ops.glob('*.ts', dir, options)).map((path) => path.slice(dir.length + 1)).sort()
  expect(byName).toEqual(['src/a.ts', 'src/deep/b.ts'])
  const byPath = (await ops.glob('src/deep/**', dir, options)).map((path) => path.slice(dir.length + 1))
  expect(byPath).toEqual(['src/deep/b.ts'])
  expect(await ops.glob('*.ts', dir, { ...options, limit: 1 })).toHaveLength(1)
})

test('grep reports matches like pi does, honours limit, and tells no match from an error', async () => {
  const found = await remoteGrep(host, dir, { pattern: 'export const one', path: 'src' })
  const lines = found.content[0]!.text.split('\n').sort()
  expect(lines).toEqual(['a.ts:1: export const one = 1', 'deep/b.ts:1: export const one = "deep"'])

  const limited = await remoteGrep(host, dir, { pattern: 'one', limit: 1 })
  expect(limited.details?.matchLimitReached).toBe(1)
  expect(limited.content[0]!.text).not.toContain('vendored')

  const ignoreCase = await remoteGrep(host, dir, { pattern: 'two', path: 'src/a.ts', ignoreCase: true, context: 1 })
  expect(ignoreCase.content[0]!.text).toBe('a.ts-1- export const one = 1\na.ts:2: const TWO = 2')

  const none = await remoteGrep(host, dir, { pattern: 'nothing-here' })
  expect(none.content[0]!.text).toBe('No matches found')
  await expect(remoteGrep(host, dir, { pattern: 'x', path: 'missing' })).rejects.toThrow(/Path not found/)
})

test('find and grep fall back to find and grep when the host has no rg', async () => {
  const bare = localTransport('bare', { ...process.env, PATH: '/usr/bin:/bin' })
  expect((await bare.run('command -v rg || echo none')).stdout.toString().trim()).toBe('none')
  const options = { ignore: ['**/node_modules/**', '**/.git/**'], limit: 10 }
  const files = (await remoteFindOps(bare).glob('*.ts', dir, options)).map((path) => path.slice(dir.length + 1)).sort()
  expect(files).toEqual(['src/a.ts', 'src/deep/b.ts'])

  const found = await remoteGrep(bare, dir, { pattern: 'export const one', path: 'src' })
  expect(found.content[0]!.text.split('\n').sort()).toEqual([
    'a.ts:1: export const one = 1',
    'deep/b.ts:1: export const one = "deep"',
  ])
  const literal = await remoteGrep(bare, dir, { pattern: 'one = "', literal: true })
  expect(literal.content[0]!.text).toBe('src/deep/b.ts:1: export const one = "deep"')
  expect((await remoteGrep(bare, dir, { pattern: 'nothing-here' })).content[0]!.text).toBe('No matches found')
})

test('bash runs in the folder, streams output, and returns the exit code', async () => {
  const ops = remoteBashOps(host)
  const chunks: string[] = []
  const result = await ops.exec(`pwd; echo "to stderr" >&2; exit 3`, join(dir, 'src'), {
    onData: (data) => chunks.push(data.toString()),
  })
  expect(result.exitCode).toBe(3)
  const output = chunks.join('')
  expect(output).toContain(join(dir, 'src'))
  expect(output).toContain('to stderr')
  expect(output).not.toContain('__AGENT_DESK_PID__')
})

test('bash stops the remote process on abort and on timeout', async () => {
  const ops = remoteBashOps(host)
  const marker = join(dir, 'still-running')
  const controller = new AbortController()
  const running = ops.exec(`sleep 2 && touch ${shq(marker)}`, dir, { onData: () => {}, signal: controller.signal })
  await Bun.sleep(200)
  controller.abort()
  await expect(running).rejects.toThrow('aborted')

  await expect(ops.exec('sleep 5', dir, { onData: () => {}, timeout: 0.3 })).rejects.toThrow('timeout:0.3')
  await Bun.sleep(2_200)
  expect(await Bun.file(marker).exists()).toBe(false)
})

test('the project AGENTS.md is read from the host when there is one', async () => {
  expect(await readRemoteAgentsFile(host, dir)).toBeNull()
  writeFileSync(join(dir, 'AGENTS.md'), '# Rules\nUse tabs.\n')
  expect(await readRemoteAgentsFile(host, dir)).toBe('# Rules\nUse tabs.\n')
})

test('the ssh transport passes safe options and one command the remote login shell can run', async () => {
  // A stand-in `ssh` that logs its arguments and runs the last one with zsh, as a login shell on the host would.
  const bin = join(dir, 'bin')
  mkdirSync(bin)
  const log = join(dir, 'ssh-args')
  writeFileSync(
    join(bin, 'ssh'),
    `#!/bin/sh\nprintf '%s\\n' "$@" > ${shq(log)}\nfor last; do :; done\nexec /bin/zsh -c "$last"\n`,
  )
  chmodSync(join(bin, 'ssh'), 0o755)
  const path = process.env.PATH
  process.env.PATH = `${bin}:${path}`
  try {
    const transport = sshTransport('devbox')
    expect(transport.loginShell).toBe(true)
    const tricky = join(dir, "it's a note.md")
    const result = await transport.run(`cat -- ${shq(tricky)}; printf %s ${shq('$HOME `x` "y"')}`)
    expect(result.code).toBe(0)
    expect(result.stdout.toString()).toBe('quote me\n$HOME `x` "y"')
    const args = readFileSync(log, 'utf8').split('\n')
    for (const option of ['BatchMode=yes', 'StrictHostKeyChecking=yes', 'ControlMaster=auto'])
      expect(args).toContain(option)
    // Options end before the host, so nothing after can be read as one.
    expect(args[args.indexOf('--') + 1]).toBe('devbox')
    expect(() => sshTransport('-oProxyCommand=x')).toThrow()
  } finally {
    process.env.PATH = path
  }
})

test('the ssh control socket stays under the 104-byte limit, in a folder only we can use', () => {
  // The default: short enough for OpenSSH even where TMPDIR is long (macOS /var/folders/...).
  const socketDir = controlSocketDir()
  expect(socketDir).not.toBeNull()
  expect(Buffer.byteLength(join(socketDir!, 'x'.repeat(40)))).toBeLessThan(104)

  // TMPDIR itself may be long, so the short candidates live under /tmp.
  const base = mkdtempSync('/tmp/ad-')
  try {
    // A candidate too long for a socket is skipped for the next one.
    const long = join(dir, 'x'.repeat(80))
    const short = join(base, 's')
    expect(controlSocketDir([long, short])).toBe(short)

    // A folder others can enter is not used: someone could put their own socket in it.
    const open = join(base, 'o')
    mkdirSync(open)
    chmodSync(open, 0o777)
    expect(controlSocketDir([open])).toBeNull()

    // Nothing fits: ssh runs without connection sharing rather than failing.
    const args = sshArgs('devbox', null)
    expect(args.some((arg) => arg.startsWith('Control'))).toBe(false)
    expect(args[args.indexOf('--') + 1]).toBe('devbox')
    expect(sshArgs('devbox', short)).toContain(`ControlPath=${join(short, '%C')}`)
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
