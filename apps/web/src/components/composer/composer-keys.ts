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

type SendKindEvent = EnterKey & { metaKey: boolean; ctrlKey: boolean }

/**
 * How a message sent while the agent is working joins the turn (docs/plan/lody-m1.md, L1): Enter queues
 * it for the end of the turn (`followUp`, it shows under Queued); ⌘/Ctrl+Enter sends it now (`steer`,
 * it goes in once the running step's tools finish), the same as the Queue sheet's up arrow. Idle, both
 * just send.
 */
export function midTurnDelivery(event: SendKindEvent): 'steer' | 'followUp' {
  return event.metaKey || event.ctrlKey ? 'steer' : 'followUp'
}
