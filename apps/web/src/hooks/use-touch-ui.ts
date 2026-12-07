import { useMediaQuery } from './use-media-query'

/**
 * Phones and coarse pointers (a narrow window, or a finger as the primary pointer).
 * Keep in sync with the `touch:` variant in index.css.
 */
export const TOUCH_UI_QUERY = '(max-width: 767px), (pointer: coarse)'

export function useTouchUi() {
  return useMediaQuery(TOUCH_UI_QUERY)
}
