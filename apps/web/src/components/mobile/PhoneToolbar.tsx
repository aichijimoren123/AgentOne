import { Folder, Plus, Search } from 'lucide-react'
import { useAuth } from '@/state/auth-context'

/**
 * Shared phone top bar from the Remote Control and Projects frames.
 * The four controls are visual this round: they do not navigate.
 */
export function PhoneToolbar() {
  const { me } = useAuth()
  const email = me?.user.email ?? 'Account'
  const initial = Array.from(email.trim())[0]?.toUpperCase() ?? '?'

  return (
    <header className="flex items-center gap-2 px-3 pt-[max(0.5rem,env(safe-area-inset-top,0px))] pb-2">
      <button type="button" aria-label={email} className="flex size-11 shrink-0 items-center justify-center">
        <span className="flex size-9 items-center justify-center rounded-full bg-[#e4e4e7] text-[15px] font-medium text-[#3f3f46]">
          {initial}
        </span>
      </button>
      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          className="flex h-11 items-center rounded-full bg-white px-3.5 text-[15px] shadow-[0_1px_2px_rgb(10_10_12/0.06)]"
        >
          <span className="text-foreground">In Review</span>
        </button>
        <button
          type="button"
          aria-label="Search"
          className="flex size-11 items-center justify-center rounded-full bg-white text-foreground shadow-[0_1px_2px_rgb(10_10_12/0.06)]"
        >
          <Search className="size-[18px]" aria-hidden="true" />
        </button>
        <button
          type="button"
          aria-label="Add"
          className="flex size-11 items-center justify-center rounded-full bg-white text-foreground shadow-[0_1px_2px_rgb(10_10_12/0.06)]"
        >
          <span className="relative">
            <Folder className="size-[18px]" aria-hidden="true" />
            <Plus className="absolute -right-1.5 -bottom-1.5 size-2.5" aria-hidden="true" strokeWidth={3} />
          </span>
        </button>
      </div>
    </header>
  )
}
