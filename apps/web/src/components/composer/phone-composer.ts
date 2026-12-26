/** The message field inside the surface: the conversation's size (Body, 17px, by default; Appearance → Text size moves it), two lines open, up to 240px. */
export const PHONE_MESSAGE_CLASS =
  'block field-sizing-content max-h-[240px] min-h-[44px] w-full resize-none overflow-y-auto overscroll-contain bg-transparent text-(length:--prose-size) leading-[1.3] text-foreground outline-none placeholder:text-muted-foreground'

/**
 * While the surface is shut the message sits in a 0px row: out of the tab order and hidden from assistive tech,
 * so the row's stand-in is the one control there. It stays mounted so the stand-in can focus it in the same tap.
 */
export function phoneMessageA11y(expanded: boolean) {
  return expanded ? {} : { tabIndex: -1, 'aria-hidden': true as const }
}
