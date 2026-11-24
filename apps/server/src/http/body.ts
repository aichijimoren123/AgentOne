/** Reading request bodies, the same way in every route. */

/** The body as a JSON object, or null when it is missing, not JSON, or not an object. */
export async function readJsonBody(c: { req: { json: () => Promise<unknown> } }) {
  try {
    const value = await c.req.json()
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null
    return value as Record<string, unknown>
  } catch {
    return null
  }
}

/** A trimmed string of at most `max` characters, or null when it is empty, too long or not a string. */
export function clipText(value: unknown, max: number) {
  if (typeof value !== 'string') return null
  const text = value.trim()
  if (!text || text.length > max) return null
  return text
}
