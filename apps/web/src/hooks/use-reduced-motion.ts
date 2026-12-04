import { useMediaQuery } from './use-media-query'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

/** Subscribes to the OS "Reduce motion" accessibility setting. */
export function useReducedMotion() {
  return useMediaQuery(REDUCED_MOTION_QUERY)
}

/** Synchronous snapshot of the OS "Reduce motion" setting for event handlers and effects. */
export function prefersReducedMotion() {
  return typeof window !== 'undefined' && window.matchMedia(REDUCED_MOTION_QUERY).matches
}
