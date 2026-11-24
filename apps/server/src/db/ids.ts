import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

/** Ids and hashes shared by every store. */

export function createId(prefix: string) {
  return `${prefix}_${randomBytes(9).toString('base64url')}`
}

export function sha256(value: string) {
  return createHash('sha256').update(value).digest('hex')
}

export function hashesEqual(left: string, right: string) {
  const a = Buffer.from(left)
  const b = Buffer.from(right)
  if (a.length !== b.length) return false
  return timingSafeEqual(a, b)
}
