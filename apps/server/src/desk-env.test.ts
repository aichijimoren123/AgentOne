import { describe, expect, test } from 'bun:test'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { takeDeskEnv } from './desk-env.ts'

describe('desk env', () => {
  test('moves every AGENT_DESK_* setting out and leaves the rest', () => {
    const env: Record<string, string | undefined> = {
      AGENT_DESK_WEB_PORT: '3000',
      AGENT_DESK_SERVER_PORT: '3010',
      AGENT_DESK_DATA: '~/.agentone',
      HOME: '/Users/me',
      PATH: '/usr/bin',
    }
    expect(takeDeskEnv(env)).toEqual({
      AGENT_DESK_WEB_PORT: '3000',
      AGENT_DESK_SERVER_PORT: '3010',
      AGENT_DESK_DATA: '~/.agentone',
    })
    expect(env).toEqual({ HOME: '/Users/me', PATH: '/usr/bin' })
  })

  test('takes PORT when it is the server port', () => {
    const env: Record<string, string | undefined> = { PORT: '3110', HOME: '/Users/me' }
    expect(takeDeskEnv(env)).toEqual({ PORT: '3110' })
    expect(env).toEqual({ HOME: '/Users/me' })
  })

  test('leaves PORT alone when AGENT_DESK_SERVER_PORT names the server port', () => {
    const env: Record<string, string | undefined> = { PORT: '8080', AGENT_DESK_SERVER_PORT: '3110' }
    expect(takeDeskEnv(env)).toEqual({ AGENT_DESK_SERVER_PORT: '3110' })
    expect(env).toEqual({ PORT: '8080' })
  })

  test('after isolateDeskEnv the desk still reads its settings, and what it starts does not see them', () => {
    // A fresh process, so the module-level isolation does not leak into the other tests.
    const module = join(import.meta.dir, 'desk-env.ts')
    const script = `
      import { deskEnv, isolateDeskEnv } from ${JSON.stringify(module)}
      isolateDeskEnv()
      const child = Bun.spawnSync(['/bin/sh', '-c', 'printf %s "$AGENT_DESK_WEB_PORT$PORT"'], { env: { ...process.env } })
      console.log(JSON.stringify({
        desk: deskEnv().AGENT_DESK_WEB_PORT,
        port: deskEnv().PORT,
        child: child.stdout.toString(),
        left: Object.keys(process.env).filter((name) => name.startsWith('AGENT_DESK_') || name === 'PORT'),
      }))
    `
    const env: Record<string, string | undefined> = { ...process.env, AGENT_DESK_WEB_PORT: '3999', PORT: '3998' }
    delete env.AGENT_DESK_SERVER_PORT
    // An empty folder: Bun loads `.env` from the working directory, and the repo's own `.env` would add settings.
    const cwd = mkdtempSync(join(tmpdir(), 'desk-env-'))
    const result = Bun.spawnSync([process.execPath, '-e', script], { env, cwd })
    expect(result.exitCode).toBe(0)
    expect(JSON.parse(result.stdout.toString())).toEqual({ desk: '3999', port: '3998', child: '', left: [] })
  })
})
