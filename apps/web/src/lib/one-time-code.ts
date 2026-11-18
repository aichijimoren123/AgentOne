// One-time codes (pairing, admin confirmation) look like K7M-2QP.

export const CODE_LENGTH = 6

export function normalizeCode(value: string) {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, CODE_LENGTH)
}

/** Formats as the user types: uppercase, separator after the third character. */
export function formatCode(value: string) {
  const raw = normalizeCode(value)
  return raw.length <= 3 ? raw : `${raw.slice(0, 3)}-${raw.slice(3)}`
}

export function isCompleteCode(value: string) {
  return normalizeCode(value).length === CODE_LENGTH
}
