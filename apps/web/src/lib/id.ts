let counter = 0

/**
 * A unique id for client-side objects. `crypto.randomUUID` is missing on plain-http LAN origins
 * (it needs a secure context), so this does not use it.
 */
export function localId(prefix = 'id') {
  counter += 1
  return `${prefix}-${Date.now().toString(36)}-${counter}-${Math.random().toString(36).slice(2, 8)}`
}
