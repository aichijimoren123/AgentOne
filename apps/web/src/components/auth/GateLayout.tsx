import type { ReactNode } from 'react'
import { Logo } from '@/components/brand/Logo'

/** Centered card used by every screen shown before the chat is available. */
export function GateLayout({
  title,
  description,
  children,
}: {
  title: string
  description: ReactNode
  children?: ReactNode
}) {
  return (
    <div className="flex min-h-full items-center justify-center px-4 py-10">
      <section className="w-full max-w-[360px] rounded-2xl border bg-card p-7 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
        <Logo className="size-8" />
        <h1 className="mt-5 text-lg font-semibold tracking-tight">{title}</h1>
        <p className="mt-1.5 text-[13px] leading-relaxed text-muted-foreground">{description}</p>
        {children}
      </section>
    </div>
  )
}
