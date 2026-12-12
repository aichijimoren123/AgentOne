import type { ComponentProps, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import { Squircle } from '@/components/ui/squircle'
import { CARD_RADIUS } from '@/lib/squircle'

/**
 * A soft gray card of rows with an optional small label above it and a note below it.
 * Rows are separated by hairlines inset to the card's padding.
 */
export function SettingsGroup({
  title,
  footer,
  children,
  className,
}: {
  title?: string
  footer?: ReactNode
  children: ReactNode
  className?: string
}) {
  return (
    <section className={cn('mb-9', className)}>
      {/* Phones: a section label in Subhead, like every list on the phone (DESIGN.md → Phone text styles). */}
      {title ? (
        <h2 className="mb-2.5 px-2 text-sm font-semibold text-foreground max-md:mb-1.5 max-md:px-1 max-md:text-subhead max-md:font-normal max-md:text-muted-foreground">
          {title}
        </h2>
      ) : null}
      {/* Continuous corners, the hairline drawn along them (components/ui/squircle.tsx). */}
      <Squircle radius={CARD_RADIUS} edge={{ token: '--border' }} className="border border-transparent bg-card px-4">
        <div className="divide-y divide-border-subtle">{children}</div>
      </Squircle>
      {footer ? (
        <div className="mt-2 px-2 text-xs leading-relaxed text-muted-foreground max-md:px-1 max-md:text-footnote">
          {footer}
        </div>
      ) : null}
    </section>
  )
}

/**
 * One row: title and description on the left, a value or control on the right. On phones the title shares its
 * line with a control that fits (iOS Settings), a wider control drops to its own line, and the description
 * always runs the full width underneath, so it is never squeezed beside a control.
 */
export function SettingsRow({ label, hint, children }: { label: ReactNode; hint?: ReactNode; children?: ReactNode }) {
  const hintClass = 'text-xs leading-[18px] text-muted-foreground max-md:text-footnote'
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 py-3 sm:flex-nowrap sm:gap-6">
      <div className="min-w-0 flex-[1_1_8rem]">
        <div className="text-sm leading-5 font-medium text-foreground max-md:text-body max-md:font-normal">{label}</div>
        {hint ? <div className={cn('mt-0.5 hidden sm:block', hintClass)}>{hint}</div> : null}
      </div>
      {children ? <div className="min-w-0 shrink-0 sm:max-w-[55%] sm:text-right">{children}</div> : null}
      {hint ? <div className={cn('order-last basis-full sm:hidden', hintClass)}>{hint}</div> : null}
    </div>
  )
}

/**
 * A path or id, selectable and wrapping instead of overflowing.
 * `ui` is the 14px settings size, used for a project's path. Everything else stays the small mono size.
 */
export function Mono({ children, size = 'small' }: { children: ReactNode; size?: 'small' | 'ui' }) {
  return (
    <code
      className={cn(
        'font-mono break-all text-foreground/75 select-all',
        size === 'ui' ? 'text-sm leading-5' : 'text-[12.5px]',
      )}
    >
      {children}
    </code>
  )
}

/** The quiet bordered button the settings rows use ("Revoke", "Sign out"). */
export function RowButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={cn(
        'h-7 rounded-lg border-border-strong bg-card px-2.5 text-[13px] font-normal shadow-none hover:bg-surface-hover',
        className,
      )}
      {...props}
    />
  )
}
