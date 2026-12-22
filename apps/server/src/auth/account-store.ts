import { randomBytes } from 'node:crypto'
import type { Database } from 'bun:sqlite'
import { createId, hashesEqual, sha256 } from '../db/ids.ts'
import type { AuthSessionDTO, DeviceDTO, UserDTO, UserRole } from '../types.ts'

export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000
export const SESSION_SLIDING_THRESHOLD_MS = 60 * 60 * 1000
export const RESET_CODE_TTL_MS = 15 * 60 * 1000
export const RESET_REQUEST_COOLDOWN_MS = 60 * 1000
export const MAX_RESET_ATTEMPTS = 5

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

type UserRow = {
  id: string
  email: string
  password_hash: string
  role: UserRole
  created_at: number
  display_name: string | null
}

type AuthSessionRow = {
  id: string
  user_id: string
  token_hash: string
  label: string
  user_agent: string
  created_at: number
  expires_at: number
  last_seen_at: number | null
}

type ResetCodeRow = {
  id: string
  user_id: string
  code_hash: string
  expires_at: number
  used_at: number | null
  attempts: number
  created_at: number
}

let dummyHashPromise: Promise<string> | null = null

function getDummyHash() {
  dummyHashPromise ??= Bun.password.hash('agent-desk-timing-equalization', { algorithm: 'argon2id' })
  return dummyHashPromise
}

export function normalizeEmail(input: unknown): string | null {
  if (typeof input !== 'string') return null
  const email = input.trim().toLowerCase()
  if (!email || email.length > 254) return null
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return null
  return email
}

export const MAX_DISPLAY_NAME = 60

/** One line, no control characters, single spaces. Empty means no name. */
export function normalizeDisplayName(
  input: unknown,
): { ok: true; displayName: string | null } | { ok: false; error: string } {
  if (input !== null && typeof input !== 'string') return { ok: false, error: 'Display name must be text.' }
  const name = (input ?? '').replace(/[\s\p{Cc}]+/gu, ' ').trim()
  if (name.length > MAX_DISPLAY_NAME) {
    return { ok: false, error: `Display name must be at most ${MAX_DISPLAY_NAME} characters.` }
  }
  return { ok: true, displayName: name || null }
}

export function setDisplayName(db: Database, userId: string, displayName: string | null): UserDTO | null {
  db.query('UPDATE users SET display_name = ? WHERE id = ?').run(displayName, userId)
  const row = db.query<UserRow, [string]>('SELECT * FROM users WHERE id = ?').get(userId)
  return row ? toUserDTO(row) : null
}

export function validatePassword(input: unknown): { ok: true; password: string } | { ok: false; error: string } {
  if (typeof input !== 'string') return { ok: false, error: 'Password is required.' }
  if (input.length < 8) return { ok: false, error: 'Password must be at least 8 characters.' }
  if (input.length > 256) return { ok: false, error: 'Password must be at most 256 characters.' }
  if (input.trim().length === 0) return { ok: false, error: 'Password cannot be only whitespace.' }
  if (new Set(input).size < 2) return { ok: false, error: 'Choose a less predictable password.' }
  return { ok: true, password: input }
}

export function hashPassword(password: string) {
  return Bun.password.hash(password, { algorithm: 'argon2id' })
}

export function verifyPassword(password: string, hash: string) {
  return Bun.password.verify(password, hash)
}

export function generateOneTimeCode(length = 8) {
  const bytes = randomBytes(length)
  let raw = ''
  for (const byte of bytes) raw += CODE_ALPHABET[byte % CODE_ALPHABET.length]
  return raw
}

export function formatOneTimeCode(raw: string) {
  if (raw.length <= 4) return raw
  const half = Math.ceil(raw.length / 2)
  return `${raw.slice(0, half)}-${raw.slice(half)}`
}

export function normalizeOneTimeCode(input: string) {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function countUsers(db: Database) {
  return (db.query<{ n: number }, []>('SELECT COUNT(*) AS n FROM users').get()?.n ?? 0) as number
}

export function getOwnerUser(db: Database): UserDTO | null {
  const row = db.query<UserRow, []>('SELECT * FROM users ORDER BY created_at LIMIT 1').get()
  return row ? toUserDTO(row) : null
}

export function findUserByEmail(db: Database, emailInput: string): UserRow | null {
  const email = normalizeEmail(emailInput)
  if (!email) return null
  return db.query<UserRow, [string]>('SELECT * FROM users WHERE email = ?').get(email)
}

function hasTerminalsTable(db: Database) {
  return Boolean(db.query(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'terminals'`).get())
}

export function cleanSessionLabel(rawLabel: unknown, userAgent: string) {
  if (typeof rawLabel === 'string') {
    const trimmed = rawLabel.trim().slice(0, 60)
    if (trimmed) return trimmed
  }
  return describeUserAgent(userAgent)
}

function describeUserAgent(ua: string) {
  if (!ua) return 'Browser'
  const os = /iPhone/i.test(ua)
    ? 'iPhone'
    : /iPad/i.test(ua)
      ? 'iPad'
      : /Android/i.test(ua)
        ? 'Android'
        : /Macintosh|Mac OS X/i.test(ua)
          ? 'Mac'
          : /Windows/i.test(ua)
            ? 'Windows'
            : /Linux/i.test(ua)
              ? 'Linux'
              : ''
  const browser = /Edg\//i.test(ua)
    ? 'Edge'
    : /Chrome\//i.test(ua) && !/Chromium/i.test(ua)
      ? 'Chrome'
      : /Firefox\//i.test(ua)
        ? 'Firefox'
        : /Safari\//i.test(ua) && !/Chrome\//i.test(ua)
          ? 'Safari'
          : ''
  if (browser && os) return `${browser} on ${os}`
  return browser || os || 'Browser'
}

function createAuthSessionRow(
  db: Database,
  userId: string,
  options: { label: string; userAgent: string; now: number; ttlMs?: number },
) {
  const id = createId('sess')
  const token = randomBytes(32).toString('base64url')
  const expiresAt = options.now + (options.ttlMs ?? SESSION_TTL_MS)
  db.query(
    `INSERT INTO auth_sessions (
      id, user_id, token_hash, label, user_agent, created_at, expires_at, last_seen_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  ).run(
    id,
    userId,
    sha256(token),
    options.label.slice(0, 60) || 'Browser',
    options.userAgent.slice(0, 240),
    options.now,
    expiresAt,
    options.now,
  )
  const row = db.query<AuthSessionRow, [string]>('SELECT * FROM auth_sessions WHERE id = ?').get(id)!
  return { session: toSessionDTO(row), token }
}

/**
 * Registers the hub/desk's first (owner) account inside an IMMEDIATE transaction so two concurrent
 * requests cannot both become owner. Any already-joined unowned terminals are absorbed at once.
 */
export function registerOwner(
  db: Database,
  input: { email: string; passwordHash: string; label?: string; userAgent?: string; now?: number },
):
  | { ok: true; user: UserDTO; session: AuthSessionDTO; token: string; absorbedTerminals: number }
  | { ok: false; reason: 'registration_closed' } {
  const email = normalizeEmail(input.email)
  if (!email) throw new Error('Invalid email')
  const now = input.now ?? Date.now()
  const userAgent = input.userAgent ?? ''
  const label = cleanSessionLabel(input.label, userAgent)

  return db
    .transaction(() => {
      if (countUsers(db) > 0) return { ok: false as const, reason: 'registration_closed' as const }
      const userId = createId('usr')
      db.query(`INSERT INTO users (id, email, password_hash, role, created_at) VALUES (?, ?, ?, 'owner', ?)`).run(
        userId,
        email,
        input.passwordHash,
        now,
      )
      let absorbedTerminals = 0
      if (hasTerminalsTable(db)) {
        absorbedTerminals = db.query('UPDATE terminals SET user_id = ? WHERE user_id IS NULL').run(userId).changes
      }
      const user = toUserDTO(db.query<UserRow, [string]>('SELECT * FROM users WHERE id = ?').get(userId)!)
      const { session, token } = createAuthSessionRow(db, userId, { label, userAgent, now })
      return { ok: true as const, user, session, token, absorbedTerminals }
    })
    .immediate()
}

export async function loginWithPassword(
  db: Database,
  input: { email: string; password: string; label?: string; userAgent?: string; now?: number },
): Promise<{ user: UserDTO; session: AuthSessionDTO; token: string } | null> {
  const row = findUserByEmail(db, input.email)
  const hash = row ? row.password_hash : await getDummyHash()
  const valid = await verifyPassword(input.password, hash)
  if (!row || !valid) return null

  const now = input.now ?? Date.now()
  const userAgent = input.userAgent ?? ''
  const label = cleanSessionLabel(input.label, userAgent)

  return db.transaction(() => {
    db.query('DELETE FROM auth_sessions WHERE expires_at <= ?').run(now)
    const { session, token } = createAuthSessionRow(db, row.id, { label, userAgent, now })
    return { user: toUserDTO(row), session, token }
  })()
}

export function findAuthSessionByToken(
  db: Database,
  token: string,
  now = Date.now(),
): { user: UserDTO; session: AuthSessionDTO } | null {
  if (!token) return null
  const tokenHash = sha256(token)
  const row = db.query<AuthSessionRow, [string]>('SELECT * FROM auth_sessions WHERE token_hash = ?').get(tokenHash)
  if (!row) return null
  if (!hashesEqual(tokenHash, row.token_hash)) return null
  if (row.expires_at <= now) {
    db.query('DELETE FROM auth_sessions WHERE id = ?').run(row.id)
    return null
  }
  const userRow = db.query<UserRow, [string]>('SELECT * FROM users WHERE id = ?').get(row.user_id)
  if (!userRow) return null
  return { user: toUserDTO(userRow), session: toSessionDTO(row) }
}

/** Updates `last_seen_at` and performs sliding `expires_at` renewal when enough of the TTL has elapsed. */
export function touchAuthSession(
  db: Database,
  session: AuthSessionDTO,
  now = Date.now(),
): { session: AuthSessionDTO; renewed: boolean } {
  const remaining = session.expiresAt - now
  const shouldSlide = remaining < SESSION_TTL_MS - SESSION_SLIDING_THRESHOLD_MS
  const nextExpiresAt = shouldSlide ? now + SESSION_TTL_MS : session.expiresAt
  db.query('UPDATE auth_sessions SET last_seen_at = ?, expires_at = ? WHERE id = ?').run(now, nextExpiresAt, session.id)
  return {
    session: { ...session, lastSeenAt: now, expiresAt: nextExpiresAt },
    renewed: shouldSlide,
  }
}

export function listAuthSessions(db: Database, userId: string, now = Date.now()): AuthSessionDTO[] {
  db.query('DELETE FROM auth_sessions WHERE user_id = ? AND expires_at <= ?').run(userId, now)
  const rows = db
    .query<AuthSessionRow, [string]>(
      'SELECT * FROM auth_sessions WHERE user_id = ? ORDER BY COALESCE(last_seen_at, created_at) DESC',
    )
    .all(userId)
  return rows.map(toSessionDTO)
}

export function revokeAuthSession(db: Database, id: string, userId?: string) {
  const result = userId
    ? db.query('DELETE FROM auth_sessions WHERE id = ? AND user_id = ?').run(id, userId)
    : db.query('DELETE FROM auth_sessions WHERE id = ?').run(id)
  return result.changes > 0
}

export async function changePasswordWithCurrent(
  db: Database,
  input: { userId: string; currentPassword: string; newPasswordHash: string; keepSessionId?: string },
): Promise<{ ok: true; revokedSessionIds: string[] } | { ok: false; reason: 'invalid_current' | 'not_found' }> {
  const userRow = db.query<UserRow, [string]>('SELECT * FROM users WHERE id = ?').get(input.userId)
  if (!userRow) return { ok: false, reason: 'not_found' }
  const valid = await verifyPassword(input.currentPassword, userRow.password_hash)
  if (!valid) return { ok: false, reason: 'invalid_current' }

  return db
    .transaction(() => {
      db.query('UPDATE users SET password_hash = ? WHERE id = ?').run(input.newPasswordHash, input.userId)
      const others = input.keepSessionId
        ? db
            .query<{ id: string }, [string, string]>('SELECT id FROM auth_sessions WHERE user_id = ? AND id != ?')
            .all(input.userId, input.keepSessionId)
        : db.query<{ id: string }, [string]>('SELECT id FROM auth_sessions WHERE user_id = ?').all(input.userId)
      if (input.keepSessionId) {
        db.query('DELETE FROM auth_sessions WHERE user_id = ? AND id != ?').run(input.userId, input.keepSessionId)
      } else {
        db.query('DELETE FROM auth_sessions WHERE user_id = ?').run(input.userId)
      }
      return { ok: true as const, revokedSessionIds: others.map((row) => row.id) }
    })
    .immediate()
}

export function setUserPassword(
  db: Database,
  emailInput: string,
  passwordHash: string,
  now = Date.now(),
): { ok: true; email: string; revokedSessionIds: string[] } | { ok: false; reason: 'not_found' } {
  const userRow = findUserByEmail(db, emailInput)
  if (!userRow) return { ok: false, reason: 'not_found' }
  return db
    .transaction(() => {
      db.query('UPDATE users SET password_hash = ? WHERE id = ?').run(passwordHash, userRow.id)
      db.query('UPDATE password_reset_codes SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(now, userRow.id)
      const sessions = db
        .query<{ id: string }, [string]>('SELECT id FROM auth_sessions WHERE user_id = ?')
        .all(userRow.id)
      db.query('DELETE FROM auth_sessions WHERE user_id = ?').run(userRow.id)
      return {
        ok: true as const,
        email: userRow.email,
        revokedSessionIds: sessions.map((row) => row.id),
      }
    })
    .immediate()
}

export function issuePasswordResetCode(
  db: Database,
  emailInput: string,
  options: { ttlMs?: number; replaceUnused?: boolean; cooldownMs?: number; now?: number } = {},
):
  | { status: 'issued'; id: string; email: string; code: string; expiresAt: number }
  | { status: 'cooldown'; email: string }
  | { status: 'not_found' } {
  const userRow = findUserByEmail(db, emailInput)
  if (!userRow) return { status: 'not_found' }
  const now = options.now ?? Date.now()
  const ttlMs = options.ttlMs ?? RESET_CODE_TTL_MS

  return db
    .transaction(() => {
      db.query('DELETE FROM password_reset_codes WHERE expires_at <= ?').run(now)
      if (options.cooldownMs && options.cooldownMs > 0) {
        const recent = db
          .query<{ id: string }, [string, number, number]>(
            'SELECT id FROM password_reset_codes WHERE user_id = ? AND used_at IS NULL AND expires_at > ? AND created_at > ? LIMIT 1',
          )
          .get(userRow.id, now, now - options.cooldownMs)
        if (recent) return { status: 'cooldown' as const, email: userRow.email }
      }
      if (options.replaceUnused) {
        db.query('DELETE FROM password_reset_codes WHERE user_id = ? AND used_at IS NULL').run(userRow.id)
      }
      const raw = generateOneTimeCode(8)
      const formatted = formatOneTimeCode(raw)
      const id = createId('rst')
      const expiresAt = now + ttlMs
      db.query(
        `INSERT INTO password_reset_codes (id, user_id, code_hash, expires_at, created_at)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(id, userRow.id, sha256(raw), expiresAt, now)
      return { status: 'issued' as const, id, email: userRow.email, code: formatted, expiresAt }
    })
    .immediate()
}

export function consumePasswordResetCode(
  db: Database,
  input: { email: string; code: string; newPasswordHash: string; now?: number },
): { ok: true; userId: string; revokedSessionIds: string[] } | { ok: false; reason: 'invalid' | 'too_many_attempts' } {
  const userRow = findUserByEmail(db, input.email)
  if (!userRow) return { ok: false, reason: 'invalid' }
  const normalizedCode = normalizeOneTimeCode(input.code)
  if (!normalizedCode) return { ok: false, reason: 'invalid' }
  const now = input.now ?? Date.now()
  const candidateHash = sha256(normalizedCode)

  return db
    .transaction(() => {
      const active = db
        .query<ResetCodeRow, [string, number]>(
          'SELECT * FROM password_reset_codes WHERE user_id = ? AND used_at IS NULL AND expires_at > ? ORDER BY created_at DESC',
        )
        .all(userRow.id, now)
      if (active.length === 0) return { ok: false as const, reason: 'invalid' as const }

      const usable = active.filter((row) => row.attempts < MAX_RESET_ATTEMPTS)
      if (usable.length === 0) return { ok: false as const, reason: 'too_many_attempts' as const }

      const matched = usable.find((row) => hashesEqual(candidateHash, row.code_hash))
      if (!matched) {
        for (const row of usable) {
          db.query('UPDATE password_reset_codes SET attempts = attempts + 1 WHERE id = ?').run(row.id)
        }
        const maxed = usable.some((row) => row.attempts + 1 >= MAX_RESET_ATTEMPTS)
        return { ok: false as const, reason: maxed ? ('too_many_attempts' as const) : ('invalid' as const) }
      }

      const consumed = db
        .query('UPDATE password_reset_codes SET used_at = ? WHERE id = ? AND used_at IS NULL')
        .run(now, matched.id)
      if (consumed.changes !== 1) return { ok: false as const, reason: 'invalid' as const }
      db.query('UPDATE password_reset_codes SET used_at = ? WHERE user_id = ? AND used_at IS NULL').run(now, userRow.id)
      db.query('UPDATE users SET password_hash = ? WHERE id = ?').run(input.newPasswordHash, userRow.id)

      const sessions = db
        .query<{ id: string }, [string]>('SELECT id FROM auth_sessions WHERE user_id = ?')
        .all(userRow.id)
      db.query('DELETE FROM auth_sessions WHERE user_id = ?').run(userRow.id)
      return {
        ok: true as const,
        userId: userRow.id,
        revokedSessionIds: sessions.map((row) => row.id),
      }
    })
    .immediate()
}

export function toUserDTO(row: UserRow): UserDTO {
  return {
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    role: row.role,
    createdAt: row.created_at,
  }
}

export function toSessionDTO(row: AuthSessionRow): AuthSessionDTO {
  return {
    id: row.id,
    userId: row.user_id,
    label: row.label,
    userAgent: row.user_agent,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    lastSeenAt: row.last_seen_at,
  }
}

export function toDeviceDTOFromSession(session: AuthSessionDTO, user: UserDTO): DeviceDTO {
  return {
    id: session.id,
    label: session.label || user.email,
    pairedAt: session.createdAt,
    lastSeenAt: session.lastSeenAt,
  }
}
