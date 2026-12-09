import type { ReactNode } from 'react'
import { GlassButton } from '@/components/liquid-glass/glass-button'
import { cn } from '@/lib/utils'

/**
 * A 40px circle of the kit's tinted glass. The phone pages behind these controls are one flat
 * grey, and clear glass over a flat panel reads as a grey pill, so the fill and the thin rim
 * are the button's own colours (`material="tinted"`). `pull` stays off: a toolbar tap should
 * not drag the circle. Drawers keep `PhoneCircleButton`.
 */
export function PhoneGlassCircle({
  label,
  onClick,
  children,
}: {
  label: string
  onClick?: () => void
  children: ReactNode
}) {
  return (
    <GlassButton
      aria-label={label}
      onClick={onClick}
      size="md"
      material="tinted"
      pull={false}
      className="w-10 !px-0 border border-[#e4e4e4] bg-[#fcfcfc] text-[#1a1a1a]"
    >
      {children}
    </GlassButton>
  )
}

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
      <span className="flex size-10 items-center justify-center rounded-full border border-[#e4e4e4] bg-[#fcfcfc] text-[#1a1a1a] group-active:bg-[#f0f0f0]">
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
