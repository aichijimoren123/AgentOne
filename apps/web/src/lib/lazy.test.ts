import { expect, test } from 'bun:test'
import { isChunkLoadError, lazyNamed } from './lazy'

test('a failed download is not kept: the next preload fetches again', async () => {
  let calls = 0
  const Lazy = lazyNamed(async () => {
    calls += 1
    if (calls === 1) throw new TypeError('Failed to fetch dynamically imported module: /assets/Tab-1.js')
    return { Tab: () => null }
  }, 'Tab')
  await expect(Lazy.preload()).rejects.toThrow('dynamically imported module')
  const loaded = await Lazy.preload()
  expect(typeof loaded.Tab).toBe('function')
  // A successful download is kept.
  await Lazy.preload()
  expect(calls).toBe(2)
})

test('chunk download failures are recognised in each browser wording, other errors are not', () => {
  // Chrome, Firefox, Safari, and Vite's CSS preload.
  expect(isChunkLoadError(new TypeError('Failed to fetch dynamically imported module: https://x/assets/a.js'))).toBe(
    true,
  )
  expect(isChunkLoadError(new TypeError('error loading dynamically imported module: https://x/assets/a.js'))).toBe(true)
  expect(isChunkLoadError(new TypeError('Importing a module script failed.'))).toBe(true)
  expect(isChunkLoadError(new Error('Unable to preload CSS for /assets/a.css'))).toBe(true)
  expect(isChunkLoadError(new TypeError("Cannot read properties of undefined (reading 'id')"))).toBe(false)
  expect(isChunkLoadError(null)).toBe(false)
})
