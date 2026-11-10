import { cn } from '@/lib/utils'

export function Logo({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn('size-6 text-foreground', className)} aria-hidden="true">
      <rect width="24" height="24" rx="6.5" fill="currentColor" />
      <rect x="5" y="6.5" width="14" height="10.5" rx="2.2" fill="none" stroke="#fff" strokeWidth="1.6" />
      <rect x="7.6" y="12.6" width="5" height="1.7" rx="0.85" fill="#fff" />
    </svg>
  )
}
