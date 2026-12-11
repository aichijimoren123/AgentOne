import { afterEach, expect, test } from 'bun:test'
import { act, renderHook } from '@testing-library/react'
import { DARK_QUERY, followDisplayPrefs, usePrefs } from '@/state/prefs'
import { useColorScheme } from './color-scheme'

const realMatchMedia = window.matchMedia

afterEach(() => {
  window.matchMedia = realMatchMedia
  document.documentElement.classList.remove('dark')
})

/** A fake OS appearance that can be flipped, like System Settings → Appearance. */
function installSystem(dark: boolean) {
  const listeners = new Set<() => void>()
  const query = {
    matches: dark,
    media: DARK_QUERY,
    addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
  }
  window.matchMedia = ((media: string) => (media === DARK_QUERY ? query : realMatchMedia(media))) as typeof matchMedia
  return {
    set(next: boolean) {
      query.matches = next
      for (const listener of listeners) listener()
    },
    listeners,
  }
}

test('the html class follows the OS appearance, including a change while the page is open', () => {
  const system = installSystem(true)
  // Appearance → Theme left on System: the class follows the OS (followDisplayPrefs took over from
  // followSystemColorScheme when the Theme setting arrived).
  usePrefs.setState({ theme: 'system' })
  const stop = followDisplayPrefs()
  expect(document.documentElement.classList.contains('dark')).toBe(true)

  system.set(false)
  expect(document.documentElement.classList.contains('dark')).toBe(false)
  system.set(true)
  expect(document.documentElement.classList.contains('dark')).toBe(true)

  stop()
  expect(system.listeners.size).toBe(0)
  delete document.documentElement.dataset.contrast
})

test('useColorScheme reads the html class and updates when it changes', async () => {
  const { result } = renderHook(() => useColorScheme())
  expect(result.current).toBe('light')
  await act(async () => {
    document.documentElement.classList.add('dark')
    // MutationObserver callbacks are queued; give them a turn.
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  expect(result.current).toBe('dark')
})
