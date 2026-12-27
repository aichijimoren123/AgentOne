import { useSettingsSheet } from '@/state/settings-sheet'
import { useAuth } from '@/state/auth-context'
import { DevicePicker } from './DevicePicker'

/**
 * The signed-in account. The letter is the email's first character, not a fixed glyph. A tap opens the
 * Settings sheet, the phone's way into them (DESIGN.md → Phone → Settings).
 */
export function PhoneAvatar() {
  const { me } = useAuth()
  const email = me?.user.email ?? 'Account'
  const initial = Array.from((me?.user.displayName || email).trim())[0]?.toUpperCase() ?? '?'

  return (
    <button
      type="button"
      aria-label={`Settings, signed in as ${email}`}
      onClick={() => useSettingsSheet.getState().show()}
      className="flex size-11 shrink-0 items-center justify-center rounded-full border border-border bg-card transition-colors active:bg-foreground/12 active:duration-0"
    >
      <span className="flex size-9 items-center justify-center rounded-full bg-control-fill text-subhead font-medium text-secondary-foreground">
        {initial}
      </span>
    </button>
  )
}

/**
 * The All devices page's bar: the account and the device picker. Search and add belong to one device's workspaces.
 */
export function PhoneToolbar() {
  return (
    <header className="flex items-center gap-2 px-4 pt-[max(0.375rem,env(safe-area-inset-top,0px))] pb-2">
      <PhoneAvatar />
      <DevicePicker />
    </header>
  )
}
