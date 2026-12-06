import { afterEach, expect, test } from 'bun:test'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  LOCAL_PUBLIC_URL,
  assertLocalDataDir,
  assertLocalPublicUrl,
  childEnv,
  extractJoinCode,
  firstRunInstructions,
  foreignLinkMessage,
  invalidLinkMessage,
  localBanner,
  localDataDir,
  localDeskEnv,
  localDevMainStarted,
  localJoinArgs,
  parseLocalArgs,
  productionDataDir,
  readLocalLink,
  removeLocalDevData,
  resetAllowed,
  resetDoneMessage,
} from '../../../scripts/local.ts'

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

function tempHome() {
  const home = mkdtempSync(join(tmpdir(), 'agentone-local-home-'))
  roots.push(home)
  return home
}

test('importing the local dev script does not start it', () => {
  expect(localDevMainStarted()).toBe(false)
})

test('the local public URL is loopback HTTP on 3110', () => {
  expect(LOCAL_PUBLIC_URL).toBe('http://127.0.0.1:3110')
  expect(assertLocalPublicUrl(LOCAL_PUBLIC_URL)).toBe(LOCAL_PUBLIC_URL)
  expect(assertLocalPublicUrl('http://127.0.0.1:3110/')).toBe('http://127.0.0.1:3110')
  expect(assertLocalPublicUrl('http://localhost:3110')).toBe('http://localhost:3110')
  expect(assertLocalPublicUrl('http://[::1]:3110')).toBe('http://[::1]:3110')
})

test('a missing or non-local public URL is refused, including xbots.now', () => {
  expect(() => assertLocalPublicUrl(undefined)).toThrow(/xbots\.now/)
  expect(() => assertLocalPublicUrl('')).toThrow(/xbots\.now/)
  expect(() => assertLocalPublicUrl('   ')).toThrow(/xbots\.now/)
  expect(() => assertLocalPublicUrl('https://xbots.now')).toThrow(/xbots\.now/)
  expect(() => assertLocalPublicUrl('http://xbots.now')).toThrow(/xbots\.now/)
  expect(() => assertLocalPublicUrl('https://127.0.0.1:3110')).toThrow(/loopback HTTP/)
  expect(() => assertLocalPublicUrl('http://example.com:3110')).toThrow(/loopback HTTP/)
  expect(() => assertLocalPublicUrl('http://0.0.0.0:3110')).toThrow(/loopback HTTP/)
  expect(() => assertLocalPublicUrl('not a url')).toThrow(/not a URL/)
})

test('local data must be ~/.agentone-dev and must not be the production directory', () => {
  const home = tempHome()
  expect(localDataDir(home)).toBe(join(home, '.agentone-dev'))
  expect(productionDataDir(home)).toBe(join(home, '.agentone'))
  expect(() => assertLocalDataDir(join(home, '.agentone-dev'), home)).not.toThrow()
  expect(() => assertLocalDataDir(join(home, '.agentone'), home)).toThrow(/production/)
  expect(() => assertLocalDataDir(join(home, 'elsewhere'), home)).toThrow(/agentone-dev only/)
})

test('a symlink at ~/.agentone-dev is refused, and production data is left in place', () => {
  const home = tempHome()
  const prod = join(home, '.agentone')
  mkdirSync(prod)
  writeFileSync(join(prod, 'keep.txt'), 'prod')
  symlinkSync(prod, join(home, '.agentone-dev'))

  expect(() => removeLocalDevData(home)).toThrow(/production/)
  expect(readFileSync(join(prod, 'keep.txt'), 'utf8')).toBe('prod')
  expect(lstatSync(join(home, '.agentone-dev')).isSymbolicLink()).toBe(true)
})

test('a symlink to some other directory is not deleted', () => {
  const home = tempHome()
  const other = join(home, 'other')
  mkdirSync(other)
  writeFileSync(join(other, 'keep.txt'), 'other')
  symlinkSync(other, join(home, '.agentone-dev'))

  expect(() => removeLocalDevData(home)).toThrow(/symlink/)
  expect(readFileSync(join(other, 'keep.txt'), 'utf8')).toBe('other')
})

test('reset deletes only ~/.agentone-dev', () => {
  const home = tempHome()
  const local = join(home, '.agentone-dev')
  const prod = join(home, '.agentone')
  mkdirSync(local)
  writeFileSync(join(local, 'link.json'), '{}\n')
  mkdirSync(prod)
  writeFileSync(join(prod, 'keep.txt'), 'prod')

  const result = removeLocalDevData(home)
  expect(result.deleted).toBe(true)
  expect(result.path).toBe(local)
  expect(existsSync(local)).toBe(false)
  expect(readFileSync(join(prod, 'keep.txt'), 'utf8')).toBe('prod')
  expect(removeLocalDevData(home).deleted).toBe(false)
})

test('localDeskEnv forces the loopback hub and ignores a production URL in the parent environment', () => {
  const home = tempHome()
  const local = localDeskEnv('/repo', home)
  expect(local).toEqual({
    AGENT_DESK_DATA: join(home, '.agentone-dev'),
    AGENT_DESK_PUBLIC_URL: 'http://127.0.0.1:3110',
    AGENT_DESK_SERVER_PORT: '3110',
    AGENT_DESK_WEB_PORT: '3100',
    AGENT_DESK_WEB_DIR: '/repo/apps/web/dist',
    AGENT_DESK_NAME: 'local-dev',
    AGENT_DESK_ORIGINS: 'http://127.0.0.1:3100,http://localhost:3100',
  })

  const env = childEnv(
    {
      PATH: '/usr/bin',
      AGENT_DESK_PUBLIC_URL: 'https://xbots.now',
      AGENT_DESK_DATA: join(home, '.agentone'),
      AGENT_DESK_ORIGINS: 'https://xbots.now',
    },
    local,
  )
  expect(env.PATH).toBe('/usr/bin')
  expect(env.AGENT_DESK_PUBLIC_URL).toBe('http://127.0.0.1:3110')
  expect(env.AGENT_DESK_DATA).toBe(join(home, '.agentone-dev'))
  expect(env.AGENT_DESK_ORIGINS).toBe('http://127.0.0.1:3100,http://localhost:3100')
  expect(env.AGENT_DESK_PUBLIC_URL).not.toContain('xbots.now')
})

test('a pasted join command yields a local join, and the production hub in the paste is dropped', () => {
  expect(extractJoinCode('  ABCD-EFGH  ')).toBe('ABCD-EFGH')
  expect(extractJoinCode('--code=ABCD-EFGH')).toBe('ABCD-EFGH')
  expect(extractJoinCode('bun apps/server/src/index.ts terminal join https://xbots.now --code ABCD-EFGH')).toBe(
    'ABCD-EFGH',
  )
  expect(extractJoinCode('terminal join http://127.0.0.1:3110 --code "K7M2-QP9R" --name other')).toBe('K7M2-QP9R')
  expect(extractJoinCode('')).toBeNull()
  expect(extractJoinCode('bun apps/server/src/index.ts terminal join https://xbots.now')).toBeNull()

  const args = localJoinArgs(
    'bun apps/server/src/index.ts terminal join https://xbots.now --code ABCD-EFGH',
    LOCAL_PUBLIC_URL,
    'local-dev',
  )
  expect(args).toEqual([
    'bun',
    'apps/server/src/index.ts',
    'terminal',
    'join',
    'http://127.0.0.1:3110',
    '--code',
    'ABCD-EFGH',
    '--name',
    'local-dev',
  ])
  expect(args?.join(' ')).not.toContain('xbots.now')
})

test('link.json starts the terminal only when it already points at the local hub', () => {
  const home = tempHome()
  const data = join(home, '.agentone-dev')
  mkdirSync(data)
  expect(readLocalLink(data, LOCAL_PUBLIC_URL)).toEqual({ kind: 'missing' })

  writeFileSync(join(data, 'link.json'), '{')
  expect(readLocalLink(data, LOCAL_PUBLIC_URL).kind).toBe('invalid')

  writeFileSync(join(data, 'link.json'), JSON.stringify({ hub: 'https://xbots.now', terminalId: 't', token: 'x' }))
  const foreign = readLocalLink(data, LOCAL_PUBLIC_URL)
  expect(foreign).toEqual({ kind: 'other', hub: 'https://xbots.now' })
  if (foreign.kind === 'other') expect(foreignLinkMessage(foreign.hub, LOCAL_PUBLIC_URL)).toContain('xbots.now')

  writeFileSync(join(data, 'link.json'), JSON.stringify({ hub: 'http://127.0.0.1:3110/', terminalId: 't', token: 'x' }))
  expect(readLocalLink(data, LOCAL_PUBLIC_URL)).toEqual({ kind: 'local', hub: 'http://127.0.0.1:3110' })
  expect(invalidLinkMessage()).toContain('不会动 ~/.agentone')
})

test('the startup banner names the local data dir and public URL and says this is not production', () => {
  const home = tempHome()
  const banner = localBanner({ dataDir: localDataDir(home), publicUrl: LOCAL_PUBLIC_URL })
  expect(banner).toContain('LOCAL DEV')
  expect(banner).toContain(localDataDir(home))
  expect(banner).toContain('http://127.0.0.1:3110')
  expect(banner).toContain('NOT production')
  expect(firstRunInstructions()).toContain('http://127.0.0.1:3100')
  expect(firstRunInstructions()).toContain('Add host')
  expect(firstRunInstructions()).not.toContain('https://xbots.now')
})

test('reset confirmation is interactive on a TTY and requires --yes otherwise', () => {
  expect(resetAllowed({ tty: true, yes: true, answer: 'yes' })).toBe('ok')
  expect(resetAllowed({ tty: true, yes: true, answer: 'no' })).toBe('declined')
  expect(resetAllowed({ tty: false, yes: false, answer: 'yes' })).toBe('need-yes')
  expect(resetAllowed({ tty: false, yes: true, answer: null })).toBe('ok')
  expect(parseLocalArgs(['--', '--reset', '--yes'])).toEqual({ help: false, reset: true, yes: true, unknown: [] })
  expect(parseLocalArgs(['--help']).help).toBe(true)
  expect(parseLocalArgs(['--nope']).unknown).toEqual(['--nope'])
  expect(resetDoneMessage('/tmp/example/.agentone-dev', true)).toContain('~/.agentone was not touched')
})
