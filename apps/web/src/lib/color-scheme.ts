import { useSyncExternalStore } from 'react'

export type ColorScheme = 'light' | 'dark'

function readScheme(): ColorScheme {
  return document.documentElement.classList.contains('dark') ? 'dark' : 'light'
}

function subscribe(onChange: () => void) {
  const observer = new MutationObserver(onChange)
  observer.observe(document.documentElement, { attributes: true, attributeFilter: ['class'] })
  return () => observer.disconnect()
}

/**
 * The theme in effect, for renderers that take colors as options instead of CSS (xterm, the diff viewer).
 * Reads `<html class="dark">`, which state/prefs.ts keeps in step with Appearance → Theme and the OS.
 */
export function useColorScheme(): ColorScheme {
  return useSyncExternalStore(subscribe, readScheme, () => 'light')
}
