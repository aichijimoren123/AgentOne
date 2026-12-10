import type { ComponentProps, ReactNode } from 'react'
import { cn } from '@/lib/utils'

/**
 * A 44px hit target around a 40px opaque circle. Same fill and hairline as the Remote Control bar.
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
      <span className="flex size-10 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors group-focus-visible:ring-2 group-focus-visible:ring-ring/50 group-active:bg-foreground/12 group-active:duration-0 group-aria-expanded:bg-foreground/12">
        {children}
      </span>
    </button>
  )
}

/** The black circle's waveform mark. It is a voice affordance, not a recording control. */
export function WaveformIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn('size-5', className)} aria-hidden="true">
      <path
        d="M4 10v4M8 7v10M12 4v16M16 7v10M20 10v4"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  )
}
