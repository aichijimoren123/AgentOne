import type { ReactNode, Ref } from 'react'
import { cn } from '@/lib/utils'

/**
 * The centered reading column shared by the message list and the composer, so their edges line up:
 * 760px of content (`max-w-chat`, a token in index.css; MessageList uses the same one).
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
    <div ref={ref} className={cn('mx-auto w-full max-w-chat px-4', className)}>
      {children}
    </div>
  )
}
