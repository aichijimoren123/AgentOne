import type { MouseEvent } from 'react'

/** The message field in `ComposerCard`. It rests at two 24px lines and grows with the draft up to 240px. */
export const COMPOSER_MESSAGE_CLASS =
  'block field-sizing-content max-h-[240px] min-h-[48px] w-full resize-none overflow-y-auto bg-transparent px-0 py-0 text-(length:--prose-size) leading-[1.6] outline-none placeholder:text-muted-foreground/80'

/** The round button at the end of the card's toolbar. */
export const COMPOSER_ACTION_CLASS = 'size-8 rounded-full border-0 md:size-6'

/** Clicking the card's padding or the row's gaps still focuses the message. */
export function focusFromGap(event: MouseEvent<HTMLFormElement>, message: HTMLTextAreaElement | null) {
  const target = event.target as HTMLElement
  if (target === event.currentTarget || target.dataset.focusText !== undefined) message?.focus({ preventScroll: true })
}
