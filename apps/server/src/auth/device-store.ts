import { randomBytes } from 'node:crypto'
import type { Database } from 'bun:sqlite'
import { getSetting, setSetting } from '../db/database.ts'
import { createId, sha256 } from '../db/ids.ts'
import type { DeviceDTO } from '../types.ts'

/** Paired browsers and their pairing codes, and the personal-mode switch. */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

type DeviceRow = {
  id: string
  label: string
  pairing_code_hash: string | null
  pairing_expires_at: number | null
  pairing_attempts: number
  token_hash: string | null
  created_at: number
  paired_at: number | null
  last_seen_at: number | null
}

export function generatePairingCode() {
  const bytes = randomBytes(6)
  let raw = ''
  for (const byte of bytes) raw += ALPHABET[byte % ALPHABET.length]
  return raw
}

export function formatPairingCode(raw: string) {
  return `${raw.slice(0, 3)}-${raw.slice(3)}`
}

export function normalizePairingCode(input: string) {
  return input.toUpperCase().replace(/[^A-Z0-9]/g, '')
}

export function issuePairingCode(db: Database, ttlMs: number) {
  const now = Date.now()
  db.query(`DELETE FROM devices WHERE paired_at IS NULL`).run()
  const raw = generatePairingCode()
  db.query(
    `INSERT INTO devices (
      id, label, pairing_code_hash, pairing_expires_at, pairing_attempts, created_at
    ) VALUES (?, '', ?, ?, 0, ?)`,
  ).run(createId('dev'), sha256(raw), now + ttlMs, now)
  return formatPairingCode(raw)
}

export function getPendingDevice(db: Database) {
  return db
    .query(
      `SELECT * FROM devices
         WHERE paired_at IS NULL AND pairing_code_hash IS NOT NULL
         ORDER BY created_at DESC
         LIMIT 1`,
    )
    .get() as DeviceRow | null
}

export function registerFailedAttempt(db: Database, id: string) {
  db.query(`UPDATE devices SET pairing_attempts = pairing_attempts + 1 WHERE id = ?`).run(id)
}

export function pairDevice(db: Database, id: string, label: string, token: string) {
  const now = Date.now()
  db.query(
    `UPDATE devices
     SET label = ?,
         token_hash = ?,
         pairing_code_hash = NULL,
         pairing_expires_at = NULL,
         pairing_attempts = 0,
         paired_at = ?,
         last_seen_at = ?
     WHERE id = ?`,
  ).run(label, sha256(token), now, now, id)
  return now
}

export function revokeDevice(db: Database, id: string) {
  db.transaction(() => {
    db.query(`UPDATE devices SET token_hash = NULL WHERE id = ?`).run(id)
    // A signed-out browser gets no more notifications.
    db.query(`DELETE FROM push_subscriptions WHERE device_id = ?`).run(id)
  })()
}

export function findDeviceByToken(db: Database, token: string) {
  const row = db
    .query(`SELECT * FROM devices WHERE token_hash = ? AND paired_at IS NOT NULL`)
    .get(sha256(token)) as DeviceRow | null
  return row
}

/** Devices that are paired and not revoked, most recently seen first. */
export function listDevices(db: Database): DeviceDTO[] {
  const rows = db
    .query(
      `SELECT * FROM devices
       WHERE paired_at IS NOT NULL AND token_hash IS NOT NULL
       ORDER BY COALESCE(last_seen_at, paired_at) DESC`,
    )
    .all() as DeviceRow[]
  return rows.map((row) => toDeviceDTO(row))
}

export function touchDevice(db: Database, id: string) {
  const now = Date.now()
  db.query(`UPDATE devices SET last_seen_at = ? WHERE id = ?`).run(now, id)
  return now
}

export function toDeviceDTO(row: DeviceRow, lastSeenAt = row.last_seen_at): DeviceDTO {
  return {
    id: row.id,
    label: row.label,
    pairedAt: row.paired_at ?? 0,
    lastSeenAt,
  }
}

const TRUST_PAIRED_KEY = 'trust_paired_devices'

/** Personal mode: a paired device counts as the owner, so admin actions skip the terminal code. */
export function trustsPairedDevices(db: Database) {
  return getSetting(db, TRUST_PAIRED_KEY) === '1'
}

export function setTrustPairedDevices(db: Database, on: boolean) {
  setSetting(db, TRUST_PAIRED_KEY, on ? '1' : '0')
}
