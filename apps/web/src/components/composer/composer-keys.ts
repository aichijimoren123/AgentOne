/** Touch-first screens type on a soft keyboard, where Return sits right under the letters. */
export const TOUCH_KEYBOARD_QUERY = '(hover: none) and (pointer: coarse)'

type EnterKey = {
  key: string
  shiftKey: boolean
  isComposing: boolean
}

/**
 * Enter sends from a hardware keyboard; Shift+Enter or an IME candidate still means newline.
 * On a soft keyboard Return always adds a line, so a mistap never sends. Send is the round button.
 */
export function enterSends(event: EnterKey, touchKeyboard: boolean) {
  return event.key === 'Enter' && !event.shiftKey && !event.isComposing && !touchKeyboard
}
