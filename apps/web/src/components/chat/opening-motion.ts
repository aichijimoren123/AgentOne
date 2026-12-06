/**
 * The first message's trip from the composer to the pin is a transform, because the pinned
 * scroll offset is already the top of the list. Folding that shift into `scrollTop` only works
 * while the viewport can scroll upward; the rest stays a transform so the frame does not jump.
 */
export function foldTranslateIntoScroll(scrollTop: number, translateY: number) {
  const next = scrollTop - translateY
  if (next >= 0) return { scrollTop: next, translateY: 0 }
  return { scrollTop: 0, translateY: -next }
}

/** A wheel or key moves the opening shift. Past the pin, the leftover becomes a real scroll. */
export function nudgeOpeningShift(translateY: number, deltaY: number) {
  const next = translateY - deltaY
  if (next > 0.5) return { translateY: next, scrollDelta: 0, done: false }
  return { translateY: 0, scrollDelta: -next, done: true }
}

let releaseOpening: ((force: boolean) => void) | null = null

/** ChatView registers the in-flight entrance so a later send can take over before the scroller measures. */
export function registerOpeningRelease(release: (force: boolean) => void) {
  releaseOpening = release
  return () => {
    if (releaseOpening === release) releaseOpening = null
  }
}

export function releaseOpeningMotion(force: boolean) {
  releaseOpening?.(force)
}
