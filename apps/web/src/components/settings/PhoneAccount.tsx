import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import {
  PhoneBarAction,
  PhoneButtonRow,
  PhoneConfirmSheet,
  PhoneFieldRow,
  PhoneFormNote,
  PhoneGroup,
  PhoneInfoRow,
  PhoneNavRow,
  PhonePage,
  PhoneSwitchRow,
} from '@/components/mobile/phone-form'
import { formatRelative } from '@/lib/time'
import { useAuth } from '@/state/auth-context'
import { useServerEvents } from '@/state/events-context'
import { useTerminals } from '@/state/terminal-context'
import type { AuthSessionListItem } from '@/types'
import { MIN_PASSWORD, useAuthSessions, usePasswordChange } from './account-data'
import { PhoneBarSlot } from './PhoneBarSlot'
import { usePhoneSheetNav } from './phone-sheet-nav'

/**
 * Account on a phone (DESIGN.md → Phone → Forms): who is signed in, Change Password and Signed-in Browsers as
 * pages of their own, the trust switch, and Sign Out as the red row at the bottom, confirmed in an action sheet.
 */
export function PhoneAccount({ subpath }: { subpath: string }) {
  const [page, id] = subpath.split('/')
  if (page === 'password') return <PasswordPage />
  if (page === 'browsers' && id) return <BrowserPage sessionId={id} />
  if (page === 'browsers') return <BrowsersPage />
  return <AccountHome />
}

function AccountHome() {
  const nav = usePhoneSheetNav()
  const { me, logout } = useAuth()
  const { sessions } = useAuthSessions()
  const [confirming, setConfirming] = useState(false)
  if (!me) return null

  return (
    <PhonePage>
      <PhoneGroup label="Signed-in account">
        <PhoneInfoRow
          title={me.user.email}
          subtitle={`${me.user.role === 'owner' ? 'Owner' : me.user.role} · account created ${formatRelative(me.user.createdAt)}`}
        />
      </PhoneGroup>

      <PhoneGroup label="Security">
        <PhoneNavRow title="Change Password" onClick={() => nav.push('password', 'Change Password')} />
        <PhoneNavRow
          title="Signed-in Browsers"
          value={sessions ? String(sessions.length) : undefined}
          onClick={() => nav.push('browsers', 'Signed-in Browsers')}
        />
      </PhoneGroup>

      <TrustRow />

      <PhoneGroup label="Sign out">
        <PhoneButtonRow tone="destructive" onClick={() => setConfirming(true)}>
          Sign Out
        </PhoneButtonRow>
      </PhoneGroup>

      <PhoneConfirmSheet
        open={confirming}
        onOpenChange={setConfirming}
        message="Sign out of the desk in this browser?"
        action="Sign Out"
        onConfirm={() => void logout()}
      />
    </PhonePage>
  )
}

/** The trust switch: on standalone only, turned on from the server machine, off from anywhere. */
function TrustRow() {
  const { me } = useAuth()
  const { hub } = useTerminals()
  const [on, setOn] = useState<boolean | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(() => {
    if (hub) return
    api
      .getSecurity()
      .then((state) => {
        setOn(state.trustPairedDevices)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load this setting.')))
  }, [hub])

  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'security' || event.type === 'hello') load()
  })

  if (hub) return null
  const local = me?.local ?? false

  async function toggle(next: boolean) {
    setBusy(true)
    setError(null)
    try {
      setOn((await api.setTrustPairedDevices(next)).trustPairedDevices)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not change this setting.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <PhoneGroup
        label="Trust"
        footer={
          on
            ? 'Signed-in browsers can make admin changes without a terminal code.'
            : local
              ? 'Admin changes from other browsers need a code from the server terminal.'
              : 'Admin changes need a code from the server terminal. Turn this on from the server machine.'
        }
      >
        <PhoneSwitchRow
          title="Trust Signed-in Browsers"
          checked={on === true}
          disabled={busy || on === null || (!on && !local)}
          onChange={(checked) => void toggle(checked)}
        />
      </PhoneGroup>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </>
  )
}

/**
 * Three password fields, one per row, Save in the title bar. Length and the confirmation are checked as they are
 * typed; Return moves to the next field and Go on the last one saves. iOS offers to fill and remember them.
 */
function PasswordPage() {
  const nav = usePhoneSheetNav()
  const password = usePasswordChange()

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (await password.submit()) nav.back()
  }

  const problem = password.tooShort
    ? `Use at least ${MIN_PASSWORD} characters.`
    : password.mismatch
      ? 'The new passwords do not match.'
      : null

  return (
    <PhonePage>
      <PhoneBarSlot>
        <PhoneBarAction form="change-password" disabled={password.busy || !password.ready}>
          {password.busy ? 'Saving…' : 'Save'}
        </PhoneBarAction>
      </PhoneBarSlot>
      <form id="change-password" onSubmit={(event) => void submit(event)}>
        <PhoneGroup label="Current password">
          <PhoneFieldRow
            label="Current"
            type="password"
            autoComplete="current-password"
            enterKeyHint="next"
            placeholder="Required"
            autoFocus
            value={password.current}
            onChange={(event) => password.setCurrent(event.target.value)}
          />
        </PhoneGroup>
        <PhoneGroup
          label="New password"
          footer={problem ? undefined : 'Other browsers signed in to this account are signed out.'}
        >
          <PhoneFieldRow
            label="New"
            type="password"
            autoComplete="new-password"
            enterKeyHint="next"
            placeholder={`${MIN_PASSWORD}+ characters`}
            value={password.next}
            onChange={(event) => password.setNext(event.target.value)}
          />
          <PhoneFieldRow
            label="Verify"
            type="password"
            autoComplete="new-password"
            enterKeyHint="go"
            placeholder="Repeat it"
            value={password.confirm}
            onChange={(event) => password.setConfirm(event.target.value)}
          />
        </PhoneGroup>
      </form>
      {problem ? <PhoneFormNote tone="error">{problem}</PhoneFormNote> : null}
      {password.error ? <PhoneFormNote tone="error">{password.error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

function lastSeen(session: AuthSessionListItem) {
  return session.lastSeenAt
    ? `Last seen ${formatRelative(session.lastSeenAt)}`
    : `Signed in ${formatRelative(session.createdAt)}`
}

/** Every signed-in browser, this one first; each opens its own page. */
function BrowsersPage() {
  const nav = usePhoneSheetNav()
  const { sessions, error } = useAuthSessions()
  const sorted = sessions ? [...sessions].sort((a, b) => Number(b.current) - Number(a.current)) : null

  return (
    <PhonePage>
      <PhoneGroup
        label="Signed-in browsers"
        footer="Each stays signed in for about 30 days. Signing one out ends its session right away."
      >
        {sorted === null && !error ? <PhoneInfoRow title="Loading…" /> : null}
        {sorted?.map((session) => (
          <PhoneNavRow
            key={session.id}
            title={session.label}
            subtitle={lastSeen(session)}
            value={session.current ? 'This Browser' : undefined}
            onClick={() => nav.push(`browsers/${session.id}`, session.label)}
          />
        ))}
      </PhoneGroup>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
    </PhonePage>
  )
}

/** One browser: when it signed in and was last seen, and signing it out. */
function BrowserPage({ sessionId }: { sessionId: string }) {
  const nav = usePhoneSheetNav()
  const { sessions, error, busy, revoke } = useAuthSessions()
  const [confirming, setConfirming] = useState(false)
  const session = sessions?.find((item) => item.id === sessionId)

  if (!sessions) return <PhonePage>{null}</PhonePage>
  if (!session) {
    return (
      <PhonePage>
        <p className="py-10 text-center text-subhead text-muted-foreground">This browser is no longer signed in.</p>
      </PhonePage>
    )
  }

  return (
    <PhonePage>
      <PhoneGroup label="Browser">
        <PhoneInfoRow title="Device" value={session.label} />
        <PhoneInfoRow title="Signed In" value={formatRelative(session.createdAt)} />
        <PhoneInfoRow title="Last Seen" value={session.lastSeenAt ? formatRelative(session.lastSeenAt) : 'Never'} />
      </PhoneGroup>
      <PhoneGroup label="Sign out">
        <PhoneButtonRow tone="destructive" onClick={() => setConfirming(true)}>
          {session.current ? 'Sign Out of This Browser' : 'Sign Out This Browser'}
        </PhoneButtonRow>
      </PhoneGroup>
      {error ? <PhoneFormNote tone="error">{error}</PhoneFormNote> : null}
      <PhoneConfirmSheet
        open={confirming}
        onOpenChange={setConfirming}
        message={
          session.current
            ? 'You will need to sign in again here.'
            : `${session.label} is signed out right away and its live streams close.`
        }
        action="Sign Out"
        busy={busy !== null}
        onConfirm={() => {
          void revoke(session).then((done) => {
            setConfirming(false)
            if (done && !session.current) nav.back()
          })
        }}
      />
    </PhonePage>
  )
}
