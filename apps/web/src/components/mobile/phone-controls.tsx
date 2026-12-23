import type { ComponentProps, ReactNode } from 'react'
import { Check } from 'lucide-react'
import { cn } from '@/lib/utils'

/**
 * A 44px hit target around a 40px opaque circle. Same fill and hairline as the Remote Control bar. In a sheet's
 * title bar the circle fills the whole 44px (`--phone-circle`, set by `Sheet`).
 * Extra props and the ref reach the button, so it can be a menu trigger (`render={<PhoneCircleButton … />}`).
 */
export function PhoneCircleButton({
  label,
  children,
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'aria-label'> & { label: string; children?: ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      {...props}
      className={cn('group flex size-11 shrink-0 items-center justify-center outline-none', className)}
    >
      <span className="flex size-[var(--phone-circle,2.5rem)] items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors group-focus-visible:ring-2 group-focus-visible:ring-ring/50 group-active:bg-foreground/12 group-active:duration-0 group-aria-expanded:bg-foreground/12">
        {children}
      </span>
    </button>
  )
}

/**
 * Done at the right of a sheet's title bar: the same circle as `PhoneCircleButton` (44px there),
 * filled Signal Blue with a white check. Extra props (`data-done`, `data-bar-action`) reach the button.
 */
export function PhoneDoneButton({
  label = 'Done',
  className,
  ...props
}: Omit<ComponentProps<'button'>, 'aria-label' | 'children'> & { label?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      {...props}
      className={cn('group flex size-11 shrink-0 items-center justify-center outline-none', className)}
    >
      <span className="flex size-[var(--phone-circle,2.5rem)] items-center justify-center rounded-full bg-accent-blue text-white transition-colors group-focus-visible:ring-2 group-focus-visible:ring-ring/50 group-active:bg-accent-blue/80 group-active:duration-0 group-disabled:bg-control-fill group-disabled:text-faint">
        <Check className="size-5" strokeWidth={2.5} aria-hidden="true" />
      </span>
    </button>
  )
}

/** The iOS switch's track and thumb (51 × 31): blue when on, Control Fill when off. Inside a `role="switch"` row. */
export function PhoneSwitchTrack({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        'relative h-[31px] w-[51px] shrink-0 rounded-full p-0.5 transition-colors motion-reduce:transition-none',
        checked ? 'bg-accent-blue' : 'bg-control-fill',
      )}
    >
      <span
        className={cn(
          'block size-[27px] rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.2)] transition-transform motion-reduce:transition-none',
          checked && 'translate-x-5',
        )}
      />
    </span>
  )
}
