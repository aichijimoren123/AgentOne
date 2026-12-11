/** Touch-first screens type on a soft keyboard, where Return sits right under the letters. */
export const TOUCH_KEYBOARD_QUERY = '(hover: none) and (pointer: coarse)'

type EnterKey = {
  key: string
  shiftKey: boolean
  isComposing: boolean
  metaKey?: boolean
  ctrlKey?: boolean
}

/** Settings → General → Input Box → Send message. */
export type SendKey = 'enter' | 'mod-enter'

/**
 * Enter sends from a hardware keyboard; Shift+Enter or an IME candidate still means newline. With the send
 * key set to ⌘/Ctrl+Enter, plain Enter adds a line and only ⌘/Ctrl+Enter sends.
 * On a soft keyboard Return always adds a line, so a mistap never sends. Send is the round button.
 */
export function enterSends(event: EnterKey, touchKeyboard: boolean, sendKey: SendKey = 'enter') {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || touchKeyboard) return false
  return sendKey === 'enter' || Boolean(event.metaKey || event.ctrlKey)
}

type SendKindEvent = EnterKey & { metaKey: boolean; ctrlKey: boolean }

/** Settings → General → Input Box → Queued messages: what a mid-turn send does by default. */
export type MidTurn = 'queue' | 'steer'

/**
 * How a message sent while the agent is working joins the turn (docs/plan/lody-m1.md, L1). By default
 * (Queue) Enter queues it for the end of the turn (`followUp`, it shows under Queued) and ⌘/Ctrl+Enter sends
 * it now (`steer`, in once the running step's tools finish), the same as the Queue sheet's up arrow. Send
 * Immediately swaps the two. Idle, both just send.
 */
export function midTurnDelivery(
  event: SendKindEvent,
  preferred: MidTurn = 'queue',
  sendKey: SendKey = 'enter',
): 'steer' | 'followUp' {
  const usual = preferred === 'steer' ? 'steer' : 'followUp'
  // With Enter as the send key, ⌘/Ctrl+Enter is the other choice. With ⌘/Ctrl+Enter as the send key the
  // modifier is just how you send, so it always means the usual one (the Queue sheet still sends now).
  if (sendKey === 'enter' && (event.metaKey || event.ctrlKey)) return usual === 'steer' ? 'followUp' : 'steer'
  return usual
}
