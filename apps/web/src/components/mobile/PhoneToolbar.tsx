import { MOBILE_SETTINGS_STATE, navigate } from '@/hooks/use-hash-route'
import { useAuth } from '@/state/auth-context'

/**
 * The signed-in account. The letter is the email's first character, not a fixed glyph. A tap opens Settings,
 * the phone's way into them (DESIGN.md → Phone → Settings).
 */
export function PhoneAvatar() {
  const { me } = useAuth()
  const email = me?.user.email ?? 'Account'
  const initial = Array.from(email.trim())[0]?.toUpperCase() ?? '?'

  return (
    <button
      type="button"
      aria-label={`Settings, signed in as ${email}`}
      onClick={() => navigate('/settings', { state: MOBILE_SETTINGS_STATE })}
      className="flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-card transition-colors active:bg-foreground/12 active:duration-0"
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
