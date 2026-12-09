import { useAuth } from '@/state/auth-context'

/** The signed-in account. The letter is the email's first character, not a fixed glyph. */
export function PhoneAvatar() {
  const { me } = useAuth()
  const email = me?.user.email ?? 'Account'
  const initial = Array.from(email.trim())[0]?.toUpperCase() ?? '?'

  return (
    <button
      type="button"
      aria-label={email}
      className="flex size-11 shrink-0 items-center justify-center rounded-full border border-[#e4e4e4] bg-[#fcfcfc]"
    >
      <span className="flex size-9 items-center justify-center rounded-full bg-[#e6e6e6] text-[15px] font-medium text-[#3a3a3a]">
        {initial}
      </span>
    </button>
  )
}

/**
 * Phone homepage bar: the account only. Search, In Review, and add are on the workspaces page.
 */
export function PhoneToolbar() {
  return (
    <header className="flex items-center px-4 pt-[max(0.375rem,env(safe-area-inset-top,0px))] pb-2">
      <PhoneAvatar />
    </header>
  )
}
