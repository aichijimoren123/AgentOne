import { useSyncExternalStore } from 'react'

export type ColorScheme = 'light' | 'dark'

/** The OS appearance query. index.html sets `<html class="dark">` from it before the first paint. */
export const DARK_QUERY = '(prefers-color-scheme: dark)'

/**
 * Keeps `<html class="dark">` in step with the OS appearance (DESIGN.md → Colors → Dark). There is no in-app
 * switch: people choose light, dark, or automatic once, for every app. index.html runs the same few lines
 * inline so the first paint is already right; this is the module copy for code that needs it after load.
 */
export function followSystemColorScheme(root: HTMLElement = document.documentElement) {
  const query = window.matchMedia(DARK_QUERY)
  const apply = () => root.classList.toggle('dark', query.matches)
  apply()
  query.addEventListener('change', apply)
  return () => query.removeEventListener('change', apply)
}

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
 * Reads `<html class="dark">`, so it changes with the OS while the page is open.
 */
export function useColorScheme(): ColorScheme {
  return useSyncExternalStore(subscribe, readScheme, () => 'light')
}
