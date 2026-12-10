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
      className="flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-card"
    >
      <span className="flex size-9 items-center justify-center rounded-full bg-control-fill text-subhead font-medium text-secondary-foreground">
        {initial}
      </span>
    </button>
  )
}

/**
 * Phone homepage bar: the account only. Search and add are on the workspaces page.
 */
export function PhoneToolbar() {
  return (
    <header className="flex items-center px-4 pt-[max(0.375rem,env(safe-area-inset-top,0px))] pb-2">
      <PhoneAvatar />
    </header>
  )
}
