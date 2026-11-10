// localStorage can throw (private mode, blocked site data); treat it as best-effort.

export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key)
  } catch {
    return null
  }
}

export function writeStored(key: string, value: string) {
  try {
    window.localStorage.setItem(key, value)
  } catch {
    // Not persisted; the in-memory value still applies.
  }
}
