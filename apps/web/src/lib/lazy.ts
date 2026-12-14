import { lazy, type ComponentType } from 'react'

/**
 * `React.lazy` for a named export, plus `preload()` to start the download early (e.g. while the
 * browser is idle) so the chunk is usually ready by the time the component first renders.
 * A failed download is not kept: the next `preload()` or first render fetches again.
 */
export function lazyNamed<M, K extends keyof M>(load: () => Promise<M>, name: K) {
  let pending: Promise<M> | null = null
  const preload = () =>
    (pending ??= load().catch((error: unknown) => {
      pending = null
      throw error
    }))
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- the caller sees M[K]'s real props below
  const Component = lazy(async () => ({ default: (await preload())[name] as ComponentType<any> }))
  return Object.assign(Component, { preload }) as unknown as M[K] & { preload: () => Promise<M> }
}

/**
 * Whether `error` is a code chunk that failed to download, the usual sign that the hub was updated while this
 * page was open (the old build's files are gone). Chrome, Firefox and Safari each word it differently.
 */
export function isChunkLoadError(error: unknown) {
  const message = error instanceof Error ? error.message : String(error)
  return /dynamically imported module|Importing a module script failed|Unable to preload CSS/i.test(message)
}

/**
 * Runs `task` once the page has finished loading (window `load` and web fonts) and the main thread is
 * idle, so a prefetch never competes with what the first screen still needs. Returns a canceller.
 */
export function whenIdle(task: () => void, timeout = 2000) {
  let cancelled = false
  let cancelIdle = () => {}
  const loaded =
    document.readyState === 'complete'
      ? Promise.resolve()
      : new Promise<void>((done) => window.addEventListener('load', () => done(), { once: true }))
  const fonts = document.fonts?.ready ?? Promise.resolve()
  void Promise.all([loaded, fonts]).then(() => {
    if (cancelled) return
    if (typeof window.requestIdleCallback === 'function') {
      const id = window.requestIdleCallback(task, { timeout })
      cancelIdle = () => window.cancelIdleCallback(id)
    } else {
      const id = window.setTimeout(task, 200)
      cancelIdle = () => window.clearTimeout(id)
    }
  })
  return () => {
    cancelled = true
    cancelIdle()
  }
}
