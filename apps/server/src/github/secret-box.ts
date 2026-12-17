import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

/**
 * Encryption for GitHub tokens kept in the database (docs/plan/github.md §3): AES-256-GCM with a key in
 * `github.key` beside the database, made on first use and readable only by its owner. A copy of the database on
 * its own does not give the tokens away; someone with the whole data folder still gets them, the same as pi's
 * `auth.json`.
 */

const KEY_FILE = 'github.key'
const VERSION = 'v1'

export type SecretBox = { seal: (text: string) => string; open: (sealed: string) => string | null }

export function createSecretBox(dataDir: string): SecretBox {
  let key: Buffer | null = null
  const keyOf = () => (key ??= loadKey(dataDir))
  return {
    seal(text) {
      const iv = randomBytes(12)
      const cipher = createCipheriv('aes-256-gcm', keyOf(), iv)
      const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()])
      return [
        VERSION,
        iv.toString('base64url'),
        cipher.getAuthTag().toString('base64url'),
        body.toString('base64url'),
      ].join(':')
    },
    open(sealed) {
      const [version, iv, tag, body] = sealed.split(':')
      if (version !== VERSION || !iv || !tag || body === undefined) return null
      try {
        const decipher = createDecipheriv('aes-256-gcm', keyOf(), Buffer.from(iv, 'base64url'))
        decipher.setAuthTag(Buffer.from(tag, 'base64url'))
        return Buffer.concat([decipher.update(Buffer.from(body, 'base64url')), decipher.final()]).toString('utf8')
      } catch {
        // Another key (the key file was replaced) or a damaged value: as if there were none.
        return null
      }
    },
  }
}

function loadKey(dataDir: string) {
  const file = join(dataDir, KEY_FILE)
  if (existsSync(file)) {
    const key = Buffer.from(readFileSync(file, 'utf8').trim(), 'base64')
    if (key.length === 32) return key
  }
  const key = randomBytes(32)
  writeFileSync(file, key.toString('base64'), { mode: 0o600 })
  chmodSync(file, 0o600)
  return key
}
