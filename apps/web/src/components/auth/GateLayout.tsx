import type { ReactNode } from 'react'
import { Logo } from '@/components/brand/Logo'
import { cn } from '@/lib/utils'

/** Centered card used by screens shown before the main workspace is open. */
export function GateLayout({
  title,
  description,
  className,
  children,
}: {
  title: string
  description: ReactNode
  className?: string
  children?: ReactNode
}) {
  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <section
        className={cn(
          'w-full max-w-[380px] rounded-2xl border bg-card p-7 shadow-[0_1px_2px_rgb(0_0_0/0.04)]',
          className,
        )}
      >
        <Logo className="size-8" />
        <h1 className="mt-5 text-lg font-semibold tracking-tight">{title}</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{description}</p>
        {children}
      </section>
    </div>
  )
}
