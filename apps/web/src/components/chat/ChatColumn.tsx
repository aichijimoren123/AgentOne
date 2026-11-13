import type { ReactNode } from 'react'
import { cn } from '@/lib/utils'

/** The centered reading column shared by the message list and the composer, so their edges line up. */
export function ChatColumn({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={cn('mx-auto w-full max-w-[704px] px-4', className)}>{children}</div>
}
