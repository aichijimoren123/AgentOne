const FLAG = 'kbdebug'

/**
 * `?kbdebug` turns the HUD on for this browser (remembered), `?kbdebug=0` turns it off. Read once at startup.
 * Safe to call where `window` exists only; the HUD is a diagnostic for the phone keyboard and nothing else.
 */
export function keyboardDebugEnabled(search = window.location.search, storage: Storage = window.localStorage) {
  const value = new URLSearchParams(search).get(FLAG)
  try {
    if (value === '0') storage.removeItem(FLAG)
    else if (value !== null) storage.setItem(FLAG, '1')
    return storage.getItem(FLAG) === '1'
  } catch {
    return value !== null && value !== '0'
  }
}
