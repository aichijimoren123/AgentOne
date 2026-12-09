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
        <span className="flex size-10 items-center justify-center rounded-full border border-[#e5e5e5] bg-white p-[3px]">
          <span className="flex size-full items-center justify-center rounded-full bg-[#e6e6e6] text-[15px] font-medium text-[#6b6b70]">
            {initial}
          </span>
        </span>
      </button>
      <div className="ml-auto flex items-center gap-2">
        <button
          type="button"
          className="flex h-10 items-center rounded-full border border-[#e4e4e4] bg-[#fcfcfc] px-3.5 text-[15px] font-medium text-[#1a1a1a]"
        >
          In Review
        </button>
        <button type="button" aria-label="Search" className="flex size-11 items-center justify-center text-[#1a1a1a]">
          <span className="flex size-10 items-center justify-center rounded-full border border-[#e4e4e4] bg-[#fcfcfc]">
            <Search className="size-[18px]" aria-hidden="true" />
          </span>
        </button>
        <button type="button" aria-label="Add" className="flex size-11 items-center justify-center text-[#1a1a1a]">
          <span className="relative flex size-10 items-center justify-center rounded-full border border-[#e4e4e4] bg-[#fcfcfc]">
            <Folder className="size-[18px]" aria-hidden="true" />
            <Plus className="absolute -right-0.5 -bottom-0.5 size-2.5" aria-hidden="true" strokeWidth={3} />
          </span>
        </button>
      </div>
    </header>
  )
}
