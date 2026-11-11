import type { ComponentProps, ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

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
      {title ? (
        <h2 className="mb-2 px-2 text-[11.5px] font-medium tracking-[0.01em] text-muted-foreground">{title}</h2>
      ) : null}
      <div className="rounded-xl border border-border-subtle bg-surface-subtle px-3.5">
        <div className="divide-y divide-border-subtle">{children}</div>
      </div>
      {footer ? <div className="mt-2 px-2 text-[12px] leading-relaxed text-muted-foreground">{footer}</div> : null}
    </section>
  )
}

/** One row: title and description on the left, a value or control on the right (stacked on phones). */
export function SettingsRow({
  label,
  hint,
  children,
}: {
  label: ReactNode
  hint?: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:gap-6">
      <div className="min-w-0 flex-1">
        <div className="text-[13px] leading-5">{label}</div>
        {hint ? <div className="mt-0.5 text-[12px] leading-[18px] text-muted-foreground">{hint}</div> : null}
      </div>
      {children ? <div className="min-w-0 shrink-0 sm:max-w-[55%] sm:text-right">{children}</div> : null}
    </div>
  )
}

/** A path or id, selectable and wrapping instead of overflowing. */
export function Mono({ children }: { children: ReactNode }) {
  return <code className="font-mono text-[12.5px] break-all text-foreground/75 select-all">{children}</code>
}

/** The quiet bordered button the settings rows use ("Revoke", "Unpair"). */
export function RowButton({ className, ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className={cn(
        'h-7 rounded-md border-border-strong bg-card px-2.5 text-[13px] font-normal shadow-none hover:bg-surface-hover',
        className,
      )}
      {...props}
    />
  )
}
