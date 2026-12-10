import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** A 44px hit target around a 40px opaque circle. Same fill and hairline as the Remote Control bar. */
export function PhoneCircleButton({
  label,
  onClick,
  children,
  className,
}: {
  label: string
  onClick?: () => void
  children: ReactNode
  className?: string
}) {
  return (
    <button
      type="button"
      aria-label={label}
      onClick={onClick}
      className={cn('group flex size-11 shrink-0 items-center justify-center', className)}
    >
      <span className="flex size-10 items-center justify-center rounded-full border border-border bg-card text-foreground transition-colors group-active:bg-foreground/12 group-active:duration-0">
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
