import { useCallback, useEffect, useState } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { useAuth } from '@/state/auth-context'
import { useServerEvents } from '@/state/events-context'
import type { AuthSessionListItem } from '@/types'

/* What Account works with, shared by the desktop section and the phone pages. */

/** The last list loaded, so the next page (the list, one browser) shows it at once while it reloads. */
let lastSessions: AuthSessionListItem[] | null = null

/** The browsers signed in to this account, reloaded when devices change. */
export function useAuthSessions() {
  const { logout } = useAuth()
  const [sessions, setSessions] = useState<AuthSessionListItem[] | null>(lastSessions)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(() => {
    api
      .listAuthSessions()
      .then((list) => {
        lastSessions = list
        setSessions(list)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load signed-in browsers.')))
  }, [])

  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'devices' || event.type === 'hello') load()
  })

  /** Signs that browser out; this browser signs out of the desk. Resolves true when it worked. */
  async function revoke(session: AuthSessionListItem) {
    setBusy(session.id)
    setError(null)
    try {
      if (session.current) {
        await logout()
        return true
      }
      await api.revokeAuthSession(session.id)
      load()
      return true
    } catch (reason) {
      setError(errorMessage(reason, 'Could not sign out that browser.'))
      return false
    } finally {
      setBusy(null)
    }
  }

  return { sessions, error, busy, revoke, reload: load }
}

export const MAX_DISPLAY_NAME = 60

/** Editing the display name: the field, whether there is anything to save, and the save. */
export function useDisplayName() {
  const { me, setDisplayName } = useAuth()
  const saved = me?.user.displayName ?? ''
  const [value, setValue] = useState(saved)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  /** Resolves true when the name was saved. */
  async function submit() {
    if (busy) return false
    setBusy(true)
    setError(null)
    try {
      await setDisplayName(value.trim())
      setValue(value.trim())
      return true
    } catch (reason) {
      setError(errorMessage(reason, 'Could not save your name.'))
      return false
    } finally {
      setBusy(false)
    }
  }

  return {
    value,
    setValue: (next: string) => {
      setValue(next)
      setError(null)
    },
    changed: value.trim() !== saved,
    busy,
    error,
    submit,
  }
}

export const MIN_PASSWORD = 8

/**
 * Changing the password: the three fields, what is wrong with them as typed, and the save. The new password is
 * checked as it is typed (length, then the confirmation), so the problem shows before Save.
 */
export function usePasswordChange(onChanged?: () => void) {
  const [current, setCurrentValue] = useState('')
  const [next, setNextValue] = useState('')
  const [confirm, setConfirmValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState<string | null>(null)

  const tooShort = next.length > 0 && next.length < MIN_PASSWORD
  const mismatch = confirm.length > 0 && next !== confirm
  const ready = current.length > 0 && next.length >= MIN_PASSWORD && next === confirm

  function edited<T>(set: (value: T) => void) {
    return (value: T) => {
      set(value)
      setError(null)
      setSuccess(null)
    }
  }

  /** Checks everything, then saves. Resolves true when the password changed. */
  async function submit() {
    if (busy) return false
    setError(null)
    setSuccess(null)
    if (!current) {
      setError('Enter your current password.')
      return false
    }
    if (next.length < MIN_PASSWORD) {
      setError(`New password must be at least ${MIN_PASSWORD} characters.`)
      return false
    }
    if (next !== confirm) {
      setError('New passwords do not match.')
      return false
    }
    setBusy(true)
    try {
      await api.changePassword(current, next)
      setCurrentValue('')
      setNextValue('')
      setConfirmValue('')
      setSuccess('Password updated. Other browser sessions were signed out.')
      onChanged?.()
      return true
    } catch (reason) {
      setError(errorMessage(reason, 'Could not change password.'))
      return false
    } finally {
      setBusy(false)
    }
  }

  return {
    current,
    next,
    confirm,
    setCurrent: edited(setCurrentValue),
    setNext: edited(setNextValue),
    setConfirm: edited(setConfirmValue),
    tooShort,
    mismatch,
    ready,
    busy,
    error,
    success,
    submit,
  }
}
