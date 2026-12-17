import { afterEach, beforeEach, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { openDatabase } from '../db/database.ts'
import { createGitHubAccounts, encodeAccountToken, readsGitHub, readAccountToken, safeReturn } from './account.ts'
import { createSecretBox } from './secret-box.ts'
import type { GitHubFetch } from './github-api.ts'

/**
 * An account's GitHub link (docs/plan/github.md §4): device flow, sealed tokens, renewal, and what a host is sent.
 * GitHub is faked: tests never reach it.
 */

let dir: string
let db: ReturnType<typeof openDatabase>
let calls: { url: string; body: unknown; method: string }[]
let answer: (url: string, body: Record<string, unknown>) => Response | Promise<Response>

const githubFetch: GitHubFetch = async (input, init) => {
  const url = String(input)
  const body = init?.body && typeof init.body === 'string' ? (JSON.parse(init.body) as Record<string, unknown>) : {}
  calls.push({ url, body, method: init?.method ?? 'GET' })
  return answer(url, body)
}

const APP = { clientId: 'Iv1.test', clientSecret: null, slug: 'agent-desk' }

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'agent-desk-github-'))
  db = openDatabase(dir, dir)
  calls = []
  answer = (url) => {
    if (url.includes('/login/device/code')) {
      return Response.json({
        device_code: 'dev-1',
        user_code: '6D5E-ACFD',
        verification_uri: 'https://github.com/login/device',
        expires_in: 900,
        interval: 5,
      })
    }
    if (url.includes('/login/oauth/access_token')) {
      return Response.json({
        access_token: 'ghu_access',
        expires_in: 28800,
        refresh_token: 'ghr_refresh',
        refresh_token_expires_in: 15897600,
      })
    }
    if (url.endsWith('/user'))
      return Response.json({ id: 42, login: 'octo', avatar_url: 'https://avatars.example/octo' })
    if (url.includes('/user/installations')) return Response.json({ total_count: 2 })
    return Response.json({ message: 'Not Found' }, { status: 404 })
  }
  db.query(
    `INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u1', 'a@b.c', 'x', 'owner', 1)`,
  ).run()
})

afterEach(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})

function accounts(
  options: {
    now?: () => number
    config?: { clientId: string; clientSecret: string | null; slug: string | null } | null
  } = {},
) {
  return createGitHubAccounts({
    db,
    box: createSecretBox(dir),
    fetch: githubFetch,
    config: () => (options.config === undefined ? APP : options.config),
    ...(options.now ? { now: options.now } : {}),
  })
}

test('the device flow links the account, and the token is sealed in the database', async () => {
  const github = accounts()
  expect(await github.status('u1')).toMatchObject({
    available: true,
    linked: false,
    installUrl: 'https://github.com/apps/agent-desk/installations/new',
  })

  const start = await github.startDevice('u1')
  expect(start).toMatchObject({
    userCode: '6D5E-ACFD',
    verificationUri: 'https://github.com/login/device',
    interval: 5,
  })
  expect(calls[0].body).toEqual({ client_id: 'Iv1.test' })

  // GitHub has not been told the code yet.
  answer = (url) => Response.json(url.includes('access_token') ? { error: 'authorization_pending' } : {})
  expect(await github.pollDevice('u1')).toEqual({ status: 'pending', interval: 5 })
  // The page asks again at once (a real second has not passed): answered the same, GitHub not asked twice.
  await new Promise((resolve) => setTimeout(resolve, 1100))

  answer = (url, body) => {
    if (url.includes('access_token')) {
      expect(body).toMatchObject({
        client_id: 'Iv1.test',
        device_code: 'dev-1',
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
      })
      return Response.json({
        access_token: 'ghu_access',
        expires_in: 28800,
        refresh_token: 'ghr_refresh',
        refresh_token_expires_in: 15897600,
      })
    }
    if (url.includes('/user/installations')) return Response.json({ total_count: 2 })
    return Response.json({ id: 42, login: 'octo', avatar_url: 'https://avatars.example/octo' })
  }
  const polled = await github.pollDevice('u1')
  expect(polled).toMatchObject({ status: 'linked', account: { linked: true, login: 'octo', installations: 2 } })

  const row = db
    .query<{ access_token: string; refresh_token: string; github_id: number }, []>('SELECT * FROM github_links')
    .get()
  expect(row?.github_id).toBe(42)
  expect(row?.access_token).not.toContain('ghu_access')
  expect(row?.refresh_token).not.toContain('ghr_refresh')
  // The key sits beside the database, readable only by its owner.
  expect(statSync(join(dir, 'github.key')).mode & 0o777).toBe(0o600)
  expect(readFileSync(join(dir, 'github.key'), 'utf8').trim().length).toBeGreaterThan(40)

  expect(await github.token('u1')).toEqual({ token: 'ghu_access', login: 'octo' })
  expect(await github.status('u1')).toMatchObject({ linked: true, installations: 2, needsReconnect: false })
})

test('a token is renewed once before it expires, and a dead refresh asks for a reconnect', async () => {
  let at = 1_000_000
  const github = accounts({ now: () => at })
  answer = (url) =>
    Response.json(
      url.includes('device/code')
        ? {
            device_code: 'dev-1',
            user_code: '6D5E-ACFD',
            verification_uri: 'https://github.com/login/device',
            expires_in: 900,
            interval: 5,
          }
        : url.endsWith('/user')
          ? { id: 42, login: 'octo' }
          : url.includes('installations')
            ? { total_count: 1 }
            : {
                access_token: 'ghu_first',
                expires_in: 3600,
                refresh_token: 'ghr_first',
                refresh_token_expires_in: 100_000,
              },
    )
  await github.startDevice('u1')
  await github.pollDevice('u1')

  // Still good for an hour: no renewal.
  calls = []
  expect(await github.token('u1')).toEqual({ token: 'ghu_first', login: 'octo' })
  expect(calls).toHaveLength(0)
  expect((await github.status('u1')).installations).toBe(1)

  // Four minutes later the renewal window is reached: renewed once, however many ask at once.
  at += 3600_000 - 4 * 60_000
  answer = (url, body) => {
    if (url.includes('access_token')) {
      expect(body).toMatchObject({ grant_type: 'refresh_token', refresh_token: 'ghr_first' })
      return Response.json({
        access_token: 'ghu_second',
        expires_in: 3600,
        refresh_token: 'ghr_second',
        refresh_token_expires_in: 100_000,
      })
    }
    return Response.json({ message: 'not asked' }, { status: 500 })
  }
  const [a, b] = await Promise.all([github.token('u1'), github.token('u1')])
  expect(a).toEqual({ token: 'ghu_second', login: 'octo' })
  expect(b).toEqual(a)
  expect(calls.filter((call) => call.url.includes('access_token'))).toHaveLength(1)

  // The refresh token itself runs out (GitHub gives it about six months): the account has to connect again.
  at += 100_000 * 1000
  expect(await github.token('u1')).toBeNull()
  expect((await github.status('u1')).needsReconnect).toBe(true)
  expect(await github.token('u1')).toBeNull()
})

test('an account already linked elsewhere is refused; disconnecting forgets the link', async () => {
  const github = accounts()
  await github.startDevice('u1')
  await github.pollDevice('u1')
  db.query(
    `INSERT INTO users (id, email, password_hash, role, created_at) VALUES ('u2', 'b@b.c', 'x', 'owner', 2)`,
  ).run()
  await github.startDevice('u2')
  const polled = await github.pollDevice('u2')
  expect(polled).toEqual({ status: 'error', error: 'octo is already connected to another Agent Desk account.' })

  await github.unlink('u1')
  expect(await github.status('u1')).toMatchObject({ linked: false })
  expect(db.query('SELECT COUNT(*) AS n FROM github_links').get()).toEqual({ n: 0 })
})

test('no App configured: nothing to link with', async () => {
  const github = accounts({ config: null })
  expect(await github.status('u1')).toMatchObject({ available: false, linked: false })
  await expect(github.startDevice('u1')).rejects.toThrow('no GitHub App')
})

test('the header a host is sent carries the token, and only GitHub paths get it', () => {
  const header = encodeAccountToken({ token: 'ghu_access', login: 'octo' })
  expect(readAccountToken(header)).toEqual({ token: 'ghu_access', login: 'octo' })
  expect(readAccountToken(undefined)).toBeNull()
  expect(readAccountToken('not-json')).toBeNull()
  expect(readsGitHub('/api/sessions/s1/pull-requests')).toBe(true)
  expect(readsGitHub('/api/sessions/s1/pull-request?fresh=1')).toBe(true)
  expect(readsGitHub('/api/sessions/s1/pull-request/57/files?repo=a%2Fb')).toBe(true)
  expect(readsGitHub('/api/github')).toBe(true)
  expect(readsGitHub('/api/sessions')).toBe(false)
  // Listing and numbers belong to the chat; asking one pull request's detail is a GitHub read.
  expect(readsGitHub('/api/sessions/s1/pull-requests/57')).toBe(true)
  expect(readsGitHub('/api/sessions/s1/messages')).toBe(false)
  expect(readsGitHub('/api/hooks/abc')).toBe(false)
  expect(readsGitHub('/api/sessions/s1/messages')).toBe(false)
})

const WEB_APP = { clientId: 'Iv1.test', clientSecret: 'shh', slug: 'agent-desk' }
const CALLBACK = 'https://desk.example/auth/github/callback'

/** GitHub for the web sign-in: the token exchange answers per code, and the user is always octo (id 42). */
function webGitHub(codes: Record<string, string>) {
  answer = (url, body) => {
    if (url === 'https://github.com/login/oauth/access_token') {
      const token = codes[String(body.code)]
      return Response.json(
        token
          ? { access_token: token, expires_in: 28800 }
          : { error: 'bad_verification_code', error_description: 'The code is wrong.' },
      )
    }
    if (url === 'https://api.github.com/user') return Response.json({ id: 42, login: 'octo', avatar_url: null })
    if (url === 'https://api.github.com/user/installations?per_page=1') return Response.json({ total_count: 1 })
    return Response.json({ message: 'unexpected ' + url }, { status: 500 })
  }
}

test('one tap: GitHub is asked with the state, the callback and PKCE; coming back with the nonce links', async () => {
  const github = accounts({ config: WEB_APP })
  expect((await github.status('u1')).web).toBe(true)
  const { url, nonce } = github.startWeb('u1', CALLBACK, '#/settings/github')
  const sent = new URL(url)
  expect(`${sent.origin}${sent.pathname}`).toBe('https://github.com/login/oauth/authorize')
  expect(sent.searchParams.get('client_id')).toBe('Iv1.test')
  expect(sent.searchParams.get('redirect_uri')).toBe(CALLBACK)
  expect(sent.searchParams.get('code_challenge_method')).toBe('S256')
  const state = sent.searchParams.get('state') as string
  expect(state.length).toBeGreaterThan(40)
  // The nonce lives only in the browser; the database keeps its hash.
  expect(JSON.stringify(db.query('SELECT * FROM github_oauth_states').all())).not.toContain(nonce)

  webGitHub({ 'code-1': 'ghu_web' })
  const done = await github.finishWeb({ state, code: 'code-1', error: undefined, nonce })
  expect(done).toEqual({ returnTo: '#/settings/github', result: 'linked' })
  const exchange = calls.find((call) => call.url === 'https://github.com/login/oauth/access_token')
  expect(exchange?.body).toMatchObject({
    client_id: 'Iv1.test',
    client_secret: 'shh',
    code: 'code-1',
    redirect_uri: CALLBACK,
  })
  expect(typeof (exchange?.body as Record<string, unknown> | undefined)?.code_verifier).toBe('string')
  expect(await github.token('u1')).toEqual({ token: 'ghu_web', login: 'octo' })

  // The state is spent: the same link back again does nothing.
  const again = await github.finishWeb({ state, code: 'code-1', error: undefined, nonce })
  expect(again.result).toBe('error')
})

test('a link finished in another browser, a wrong or old state, or a refusal does not link', async () => {
  let clock = 1_000_000
  const github = accounts({ config: WEB_APP, now: () => clock })
  webGitHub({ 'code-1': 'ghu_web' })

  // Someone else's link, opened in your browser (no nonce, or theirs): refused before GitHub is asked.
  const theirs = github.startWeb('u1', CALLBACK, '#/settings/github')
  const state = new URL(theirs.url).searchParams.get('state') as string
  expect(await github.finishWeb({ state, code: 'code-1', error: undefined, nonce: undefined })).toMatchObject({
    result: 'error',
  })
  expect(calls.some((call) => call.url.includes('access_token'))).toBe(false)

  const wrong = github.startWeb('u1', CALLBACK, '#/settings/github')
  const wrongState = new URL(wrong.url).searchParams.get('state') as string
  expect(
    await github.finishWeb({ state: wrongState, code: 'code-1', error: undefined, nonce: 'not-the-nonce' }),
  ).toMatchObject({
    result: 'error',
    reason: 'Finish connecting GitHub in the browser that started it.',
  })

  expect(
    await github.finishWeb({ state: 'made-up', code: 'code-1', error: undefined, nonce: theirs.nonce }),
  ).toMatchObject({ result: 'error' })

  const slow = github.startWeb('u1', CALLBACK, '#/settings/github')
  clock += 11 * 60_000
  expect(
    await github.finishWeb({
      state: new URL(slow.url).searchParams.get('state') as string,
      code: 'code-1',
      error: undefined,
      nonce: slow.nonce,
    }),
  ).toMatchObject({
    result: 'error',
    reason: 'The sign-in took too long. Try again.',
  })

  const declined = github.startWeb('u1', CALLBACK, '#/settings/github')
  expect(
    await github.finishWeb({
      state: new URL(declined.url).searchParams.get('state') as string,
      code: undefined,
      error: 'access_denied',
      nonce: declined.nonce,
    }),
  ).toMatchObject({
    result: 'denied',
  })

  const badCode = github.startWeb('u1', CALLBACK, '#/settings/github')
  expect(
    await github.finishWeb({
      state: new URL(badCode.url).searchParams.get('state') as string,
      code: 'nope',
      error: undefined,
      nonce: badCode.nonce,
    }),
  ).toMatchObject({
    result: 'error',
    reason: 'The code is wrong.',
  })
  expect(await github.status('u1')).toMatchObject({ linked: false })
})

test('without the App’s secret there is no one-tap sign-in, only the code; return addresses stay in this app', async () => {
  const github = accounts({ config: APP })
  expect((await github.status('u1')).web).toBe(false)
  expect(() => github.startWeb('u1', CALLBACK, '#/settings/github')).toThrow('use a code instead')

  expect(safeReturn('#/settings/github')).toBe('#/settings/github')
  expect(safeReturn('#/hosts/term_1/w/p1/s/s1')).toBe('#/hosts/term_1/w/p1/s/s1')
  expect(safeReturn('https://evil.example/')).toBe('#/settings/github')
  expect(safeReturn('//evil.example')).toBe('#/settings/github')
  expect(safeReturn('#/x"><script>')).toBe('#/settings/github')
  expect(safeReturn(undefined)).toBe('#/settings/github')
})

test('the header carries where the App is installed from, and only a page on github.com', () => {
  const install = 'https://github.com/apps/agent-desk/installations/new'
  expect(readAccountToken(encodeAccountToken({ token: 't', login: 'octo', installUrl: install }))).toEqual({
    token: 't',
    login: 'octo',
    installUrl: install,
  })
  // It becomes a link in the page: anything else is dropped.
  expect(
    readAccountToken(encodeAccountToken({ token: 't', login: 'octo', installUrl: 'https://evil.example/' })),
  ).toEqual({
    token: 't',
    login: 'octo',
  })
  expect(readsGitHub('/api/github/repos?fresh=1')).toBe(true)
  expect(readsGitHub('/api/github/token')).toBe(false)
  expect(accounts({ config: APP }).installUrl()).toBe(install)
  expect(accounts({ config: { ...APP, slug: null } }).installUrl()).toBeNull()
})
