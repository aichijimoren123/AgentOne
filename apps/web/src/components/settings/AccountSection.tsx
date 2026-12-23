import { useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatRelative } from '@/lib/time'
import { useAuth } from '@/state/auth-context'
import type { AuthSessionListItem } from '@/types'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'
import { MAX_DISPLAY_NAME, useAuthSessions, useDisplayName, usePasswordChange } from './account-data'

/** Account details, logout, password change (requires current password), and active browser sessions. */
export function AccountSection() {
  const { me, logout } = useAuth()
  const [confirmLogout, setConfirmLogout] = useState(false)

  const sessionsState = useAuthSessions()
  const { sessions, error: sessionsError, busy: busySession } = sessionsState
  const [confirmingSession, setConfirmingSession] = useState<string | null>(null)
  const name = useDisplayName()
  const password = usePasswordChange(sessionsState.reload)
  const pwBusy = password.busy
  const pwError = password.error
  const pwSuccess = password.success

  function onChangePassword(event: FormEvent) {
    event.preventDefault()
    void password.submit()
  }

  async function revokeSession(session: AuthSessionListItem) {
    if (await sessionsState.revoke(session)) setConfirmingSession(null)
  }

  if (!me) return null

  return (
    <>
      <SettingsGroup title="Signed-in account">
        <SettingsRow
          label={
            <span className="flex items-center gap-2">
              <span className="truncate">{me.user.email}</span>
              <Badge variant="secondary" className="font-normal text-muted-foreground capitalize">
                {me.user.role}
              </Badge>
            </span>
          }
          hint={`Account created ${formatRelative(me.user.createdAt)}`}
        >
          {confirmLogout ? (
            <div className="flex gap-2 sm:justify-end">
              <RowButton onClick={() => setConfirmLogout(false)}>Cancel</RowButton>
              <RowButton
                className="border-destructive/30 text-destructive hover:bg-destructive-subtle hover:text-destructive"
                onClick={() => void logout()}
              >
                Sign out
              </RowButton>
            </div>
          ) : (
            <RowButton
              className="text-destructive hover:border-destructive/30 hover:bg-destructive-subtle hover:text-destructive"
              onClick={() => setConfirmLogout(true)}
            >
              Sign out
            </RowButton>
          )}
        </SettingsRow>
        <SettingsRow label="Display name" hint="Used to greet you on a new chat, on a phone.">
          <form
            className="flex items-center gap-2 sm:justify-end"
            onSubmit={(event) => {
              event.preventDefault()
              void name.submit()
            }}
          >
            <Input
              aria-label="Display name"
              autoComplete="nickname"
              maxLength={MAX_DISPLAY_NAME}
              placeholder="Your name"
              value={name.value}
              onChange={(event) => name.setValue(event.target.value)}
            />
            <Button type="submit" size="sm" disabled={name.busy || !name.changed}>
              {name.busy ? 'Saving…' : 'Save'}
            </Button>
          </form>
        </SettingsRow>
        {name.error ? (
          <SettingsRow
            label={
              <span role="alert" className="text-destructive">
                {name.error}
              </span>
            }
          />
        ) : null}
      </SettingsGroup>

      <SettingsGroup
        title="Change password"
        footer="Requires your current password. Other active browser sessions are signed out automatically."
      >
        <form onSubmit={(e) => void onChangePassword(e)} className="grid gap-3 py-3.5">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="grid gap-1.5">
              <Label htmlFor="pw-current" className="text-xs font-medium">
                Current password
              </Label>
              <Input
                id="pw-current"
                type="password"
                autoComplete="current-password"
                value={password.current}
                onChange={(e) => password.setCurrent(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="pw-new" className="text-xs font-medium">
                New password
              </Label>
              <Input
                id="pw-new"
                type="password"
                autoComplete="new-password"
                placeholder="At least 8 characters"
                value={password.next}
                onChange={(e) => password.setNext(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="pw-confirm" className="text-xs font-medium">
                Confirm password
              </Label>
              <Input
                id="pw-confirm"
                type="password"
                autoComplete="new-password"
                value={password.confirm}
                onChange={(e) => password.setConfirm(e.target.value)}
              />
            </div>
          </div>

          {pwError ? (
            <p role="alert" className="text-[13px] text-destructive">
              {pwError}
            </p>
          ) : null}
          {pwSuccess ? (
            <p role="status" className="text-[13px] text-success">
              {pwSuccess}
            </p>
          ) : null}

          <div className="flex justify-end">
            <Button type="submit" size="sm" disabled={pwBusy}>
              {pwBusy ? 'Updating…' : 'Update password'}
            </Button>
          </div>
        </form>
      </SettingsGroup>

      <SettingsGroup
        title="Signed-in browsers"
        footer="Long-lived cookie sessions (~30 days). Revoking a browser signs it out immediately and closes its live streams."
      >
        {sessions === null && !sessionsError ? <SettingsRow label="Loading…" /> : null}
        {sessions?.map((session) => (
          <SettingsRow
            key={session.id}
            label={
              <span className="flex items-center gap-2">
                <span className="truncate">{session.label}</span>
                {session.current ? (
                  <Badge variant="secondary" className="font-normal text-muted-foreground">
                    This browser
                  </Badge>
                ) : null}
              </span>
            }
            hint={`Signed in ${formatRelative(session.createdAt)}${
              session.lastSeenAt ? ` · last seen ${formatRelative(session.lastSeenAt)}` : ''
            }`}
          >
            {confirmingSession === session.id ? (
              <div className="flex gap-2 sm:justify-end">
                <RowButton disabled={busySession !== null} onClick={() => setConfirmingSession(null)}>
                  Cancel
                </RowButton>
                <RowButton
                  className="border-destructive/30 text-destructive hover:bg-destructive-subtle hover:text-destructive"
                  disabled={busySession !== null}
                  onClick={() => void revokeSession(session)}
                >
                  {busySession === session.id ? 'Working…' : session.current ? 'Sign out' : 'Revoke'}
                </RowButton>
              </div>
            ) : (
              <RowButton onClick={() => setConfirmingSession(session.id)}>
                {session.current ? 'Sign out' : 'Revoke'}
              </RowButton>
            )}
          </SettingsRow>
        ))}
        {sessionsError ? (
          <SettingsRow
            label={
              <span role="alert" className="text-destructive">
                {sessionsError}
              </span>
            }
          />
        ) : null}
      </SettingsGroup>
    </>
  )
}
