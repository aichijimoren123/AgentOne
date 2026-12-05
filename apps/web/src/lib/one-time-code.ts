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

export const RESET_CODE_LENGTH = 8

export function normalizeResetCode(value: string) {
  return value
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, RESET_CODE_LENGTH)
}

/** Formats an 8-character reset/bind code like K7M2-QP9R. */
export function formatResetCode(value: string) {
  const raw = normalizeResetCode(value)
  return raw.length <= 4 ? raw : `${raw.slice(0, 4)}-${raw.slice(4)}`
}

export function isCompleteResetCode(value: string) {
  return normalizeResetCode(value).length === RESET_CODE_LENGTH
}
