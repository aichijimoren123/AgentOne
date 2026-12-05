import { useCallback, useEffect, useState, type FormEvent } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatRelative } from '@/lib/time'
import { useAuth } from '@/state/auth-context'
import { useServerEvents } from '@/state/events-context'
import type { AuthSessionListItem } from '@/types'
import { RowButton, SettingsGroup, SettingsRow } from './SettingsGroup'
import { TrustGroup } from './TrustGroup'

/** Account details, logout, password change (requires current password), and active browser sessions. */
export function AccountSection() {
  const { me, logout } = useAuth()
  const [confirmLogout, setConfirmLogout] = useState(false)

  // Change password state
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [pwBusy, setPwBusy] = useState(false)
  const [pwError, setPwError] = useState<string | null>(null)
  const [pwSuccess, setPwSuccess] = useState<string | null>(null)

  // Active sessions
  const [sessions, setSessions] = useState<AuthSessionListItem[] | null>(null)
  const [sessionsError, setSessionsError] = useState<string | null>(null)
  const [confirmingSession, setConfirmingSession] = useState<string | null>(null)
  const [busySession, setBusySession] = useState<string | null>(null)

  const loadSessions = useCallback(() => {
    api
      .listAuthSessions()
      .then((list) => {
        setSessions(list)
        setSessionsError(null)
      })
      .catch((reason: unknown) => setSessionsError(errorMessage(reason, 'Could not load signed-in browsers.')))
  }, [])

  useEffect(loadSessions, [loadSessions])
  useServerEvents((event) => {
    if (event.type === 'devices' || event.type === 'hello') loadSessions()
  })

  async function onChangePassword(event: FormEvent) {
    event.preventDefault()
    if (pwBusy) return
    setPwError(null)
    setPwSuccess(null)
    if (!currentPassword) {
      setPwError('Enter your current password.')
      return
    }
    if (newPassword.length < 8) {
      setPwError('New password must be at least 8 characters.')
      return
    }
    if (newPassword !== confirmPassword) {
      setPwError('New passwords do not match.')
      return
    }
    setPwBusy(true)
    try {
      await api.changePassword(currentPassword, newPassword)
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
      setPwSuccess('Password updated. Other browser sessions were signed out.')
      loadSessions()
    } catch (reason) {
      setPwError(errorMessage(reason, 'Could not change password.'))
    } finally {
      setPwBusy(false)
    }
  }

  async function revokeSession(session: AuthSessionListItem) {
    setBusySession(session.id)
    setSessionsError(null)
    try {
      if (session.current) {
        await logout()
        return
      }
      await api.revokeAuthSession(session.id)
      setConfirmingSession(null)
      loadSessions()
    } catch (reason) {
      setSessionsError(errorMessage(reason, 'Could not sign out that browser.'))
    } finally {
      setBusySession(null)
    }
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
                value={currentPassword}
                onChange={(e) => {
                  setCurrentPassword(e.target.value)
                  setPwError(null)
                  setPwSuccess(null)
                }}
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
                value={newPassword}
                onChange={(e) => {
                  setNewPassword(e.target.value)
                  setPwError(null)
                  setPwSuccess(null)
                }}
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
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value)
                  setPwError(null)
                  setPwSuccess(null)
                }}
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

      <TrustGroup />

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
