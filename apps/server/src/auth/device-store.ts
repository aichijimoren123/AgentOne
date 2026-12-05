import { randomBytes } from 'node:crypto'
import type { Database } from 'bun:sqlite'
import { getSetting, setSetting } from '../db/database.ts'

/** One-time code formatting (admin confirmations & fallback join codes) and personal-mode security switch. */

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'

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

const TRUST_PAIRED_KEY = 'trust_paired_devices'

/** Personal mode: a signed-in browser counts as the owner, so admin actions skip the terminal code. */
export function trustsPairedDevices(db: Database) {
  return getSetting(db, TRUST_PAIRED_KEY) === '1'
}

export function setTrustPairedDevices(db: Database, on: boolean) {
  setSetting(db, TRUST_PAIRED_KEY, on ? '1' : '0')
}
