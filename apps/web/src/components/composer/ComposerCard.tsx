import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

type ComposerCardProps = Omit<ComponentProps<'form'>, 'children'> & {
  /** What goes with the message, then the field itself (`COMPOSER_MESSAGE_CLASS`). */
  message: ReactNode
  /** The row under it, ending in the round button (`COMPOSER_ACTION_CLASS`). */
  toolbar: ReactNode
}

/** The desktop composer's white card, for the chat and Side Chat alike. On phones both use `PhoneComposerSurface`. */
export function ComposerCard({ message, toolbar, className, ...form }: ComposerCardProps) {
  return (
    <form
      {...form}
      // The card is only an edge: two blocks inside it own their own padding.
      className={cn(
        'smooth-surface z-1 rounded-(--radius-composer) shadow-(--shadow-composer) [--smooth-r:var(--radius-composer)] [--smooth-fill:var(--composer)] [--smooth-edge:var(--hairline-composer)] [--smooth-outset:1px] focus-within:[--smooth-edge:var(--border-strong)]',
        className,
      )}
    >
      {/* Block one, the text: 12px above and on the sides, 8px down to the controls. */}
      <div data-slot="composer-input-block" data-focus-text className="px-3 pt-3 mb-2">
        {message}
      </div>
      {/* Block two, the controls: 12px from the card's sides and bottom, the same inset as the text. */}
      <div data-slot="composer-toolbar" data-focus-text className="flex items-center gap-1.5 px-3 pb-3">
        {toolbar}
      </div>
    </form>
  )
}
