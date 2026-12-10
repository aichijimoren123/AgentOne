/** The message field inside the surface: Body (17px, the conversation's size; iOS does not zoom at 16px and up), two lines open, up to 240px. */
export const PHONE_MESSAGE_CLASS =
  'block field-sizing-content max-h-[240px] min-h-[44px] w-full resize-none overflow-y-auto bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground'

/**
 * While the surface is shut the message sits in a 0px row: out of the tab order and hidden from assistive tech,
 * so the row's stand-in is the one control there. It stays mounted so the stand-in can focus it in the same tap.
 */
export function phoneMessageA11y(expanded: boolean) {
  return expanded ? {} : { tabIndex: -1, 'aria-hidden': true as const }
}
