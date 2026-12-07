import type { ReactNode, Ref } from 'react'
import { cn } from '@/lib/utils'

/**
 * The centered reading column shared by the message list and the composer, so their edges line up:
 * 600px of content (about 40 CJK characters or 75 Latin ones at 15px). MessageList repeats the width.
 */
export function ChatColumn({
  className,
  children,
  ref,
}: {
  className?: string
  children: ReactNode
  ref?: Ref<HTMLDivElement>
}) {
  return (
    <div ref={ref} className={cn('mx-auto w-full max-w-[632px] px-4', className)}>
      {children}
    </div>
  )
}
