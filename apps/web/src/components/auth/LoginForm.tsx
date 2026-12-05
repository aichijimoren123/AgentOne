import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, Check, Copy } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatResetCode, isCompleteResetCode } from '@/lib/one-time-code'
import { useAuth } from '@/state/auth-context'
import { GateLayout } from './GateLayout'

type View = 'login' | 'register' | 'reset'

export function LoginForm() {
  const { registrationOpen, hubMode, login, register } = useAuth()
  const [view, setView] = useState<View>(registrationOpen ? 'register' : 'login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [resetCode, setResetCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [requestingCode, setRequestingCode] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [copiedCommand, setCopiedCommand] = useState(false)

  useEffect(() => {
    if (!registrationOpen && view === 'register') setView('login')
  }, [registrationOpen, view])

  function switchView(next: View) {
    setView(next)
    setError(null)
    setNotice(null)
    setPassword('')
    setConfirmPassword('')
  }

  async function submitAuth(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setError(null)
    setNotice(null)

    const trimmedEmail = email.trim()
    if (!trimmedEmail) {
      setError('Enter your email address.')
      return
    }
    if (view === 'register') {
      if (password.length < 8) {
        setError('Password must be at least 8 characters.')
        return
      }
      if (password !== confirmPassword) {
        setError('Passwords do not match.')
        return
      }
    } else if (!password) {
      setError('Enter your password.')
      return
    }

    setBusy(true)
    try {
      if (view === 'register') await register(trimmedEmail, password)
      else await login(trimmedEmail, password)
    } catch (reason) {
      setError(errorMessage(reason, view === 'register' ? 'Could not create account.' : 'Could not sign in.'))
    } finally {
      setBusy(false)
    }
  }

  async function submitReset(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    setError(null)
    setNotice(null)

    const trimmedEmail = email.trim()
    if (!trimmedEmail) {
      setError('Enter your account email address.')
      return
    }
    if (!isCompleteResetCode(resetCode)) {
      setError('Enter the 8-character reset code from the server.')
      return
    }
    if (password.length < 8) {
      setError('New password must be at least 8 characters.')
      return
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.')
      return
    }

    setBusy(true)
    try {
      await api.resetPassword(trimmedEmail, resetCode, password)
      setResetCode('')
      setPassword('')
      setConfirmPassword('')
      setView('login')
      setNotice('Password updated. Sign in with your new password.')
    } catch (reason) {
      setError(errorMessage(reason, 'Could not reset password.'))
    } finally {
      setBusy(false)
    }
  }

  async function requestServerLogCode() {
    if (requestingCode) return
    setError(null)
    setNotice(null)
    const trimmedEmail = email.trim()
    if (!trimmedEmail) {
      setError('Enter your account email address first.')
      return
    }
    setRequestingCode(true)
    try {
      const res = await api.requestPasswordReset(trimmedEmail)
      setNotice(res.message)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not request reset code.'))
    } finally {
      setRequestingCode(false)
    }
  }

  const resetCommand = `bun apps/server/src/index.ts auth reset-code ${email.trim() || '<your-email>'}`

  async function copyCommand() {
    try {
      await navigator.clipboard.writeText(resetCommand)
      setCopiedCommand(true)
      setTimeout(() => setCopiedCommand(false), 1800)
    } catch {
      // Clipboard may be unavailable; text remains selectable.
    }
  }

  if (view === 'reset') {
    return (
      <GateLayout
        title="Reset password"
        description="This hub does not send email. Mint a one-time reset code on the server, then enter it below."
        className="max-w-[420px]"
      >
        <div className="mt-4 rounded-xl border bg-shell p-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11.5px] font-medium text-muted-foreground">Server command</span>
            <button
              type="button"
              onClick={() => void copyCommand()}
              className="inline-flex items-center gap-1 text-[11.5px] text-muted-foreground hover:text-foreground"
            >
              {copiedCommand ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
              {copiedCommand ? 'Copied' : 'Copy'}
            </button>
          </div>
          <code className="mt-1.5 block font-mono text-[12px] break-all text-foreground select-all">
            {resetCommand}
          </code>
          <div className="mt-2.5 flex items-center justify-between gap-2 border-t pt-2">
            <span className="text-[11.5px] text-muted-foreground">Or write the code to the server log:</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-[12px]"
              disabled={requestingCode}
              onClick={() => void requestServerLogCode()}
            >
              {requestingCode ? 'Writing…' : 'Log reset code'}
            </Button>
          </div>
        </div>

        <form className="mt-5 flex flex-col gap-3" onSubmit={submitReset}>
          <div className="grid gap-1.5">
            <Label htmlFor="reset-email">Email</Label>
            <Input
              id="reset-email"
              type="email"
              autoComplete="email"
              value={email}
              placeholder="you@example.com"
              onChange={(event) => setEmail(event.target.value)}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="reset-code">One-time reset code</Label>
            <Input
              id="reset-code"
              value={resetCode}
              autoCapitalize="characters"
              autoComplete="one-time-code"
              spellCheck={false}
              placeholder="K7M2-QP9R"
              className="font-mono tracking-[0.14em]"
              onChange={(event) => setResetCode(formatResetCode(event.target.value))}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="reset-password">New password</Label>
            <Input
              id="reset-password"
              type="password"
              autoComplete="new-password"
              value={password}
              placeholder="At least 8 characters"
              onChange={(event) => setPassword(event.target.value)}
            />
          </div>

          <div className="grid gap-1.5">
            <Label htmlFor="reset-confirm">Confirm new password</Label>
            <Input
              id="reset-confirm"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
          </div>

          {notice ? (
            <p role="status" className="text-[12.5px] text-success">
              {notice}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-[12.5px] text-destructive">
              {error}
            </p>
          ) : null}

          <Button type="submit" className="mt-1 h-10" disabled={busy}>
            {busy ? 'Resetting…' : 'Reset password'}
          </Button>
          <button
            type="button"
            onClick={() => switchView('login')}
            className="mt-1 inline-flex items-center justify-center gap-1.5 text-[13px] text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="size-3.5" aria-hidden="true" />
            Back to sign in
          </button>
        </form>
      </GateLayout>
    )
  }

  const isRegister = view === 'register' && registrationOpen

  return (
    <GateLayout
      title={isRegister ? 'Create owner account' : 'Sign in'}
      description={
        isRegister
          ? hubMode
            ? 'Set up the owner account for this hub. Existing connected hosts will be linked to this account.'
            : 'Set up the owner account for this Agent Desk.'
          : hubMode
            ? 'Sign in to view your bound hosts and open chats.'
            : 'Sign in with your Agent Desk email and password.'
      }
      className="max-w-[400px]"
    >
      {registrationOpen ? (
        <div className="mt-5 grid grid-cols-2 rounded-xl bg-shell p-1 text-[13px]" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={isRegister}
            onClick={() => switchView('register')}
            className={
              isRegister
                ? 'h-8 rounded-lg bg-card font-medium text-foreground shadow-xs'
                : 'h-8 rounded-lg text-muted-foreground hover:text-foreground'
            }
          >
            Create owner
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={!isRegister}
            onClick={() => switchView('login')}
            className={
              !isRegister
                ? 'h-8 rounded-lg bg-card font-medium text-foreground shadow-xs'
                : 'h-8 rounded-lg text-muted-foreground hover:text-foreground'
            }
          >
            Sign in
          </button>
        </div>
      ) : null}

      <form className="mt-5 flex flex-col gap-3" onSubmit={submitAuth}>
        <div className="grid gap-1.5">
          <Label htmlFor="auth-email">Email</Label>
          <Input
            id="auth-email"
            type="email"
            autoFocus
            autoComplete="email"
            value={email}
            placeholder="you@example.com"
            onChange={(event) => setEmail(event.target.value)}
          />
        </div>

        <div className="grid gap-1.5">
          <Label htmlFor="auth-password">Password</Label>
          <Input
            id="auth-password"
            type="password"
            autoComplete={isRegister ? 'new-password' : 'current-password'}
            value={password}
            placeholder={isRegister ? 'At least 8 characters' : ''}
            onChange={(event) => setPassword(event.target.value)}
          />
        </div>

        {isRegister ? (
          <div className="grid gap-1.5">
            <Label htmlFor="auth-confirm">Confirm password</Label>
            <Input
              id="auth-confirm"
              type="password"
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(event) => setConfirmPassword(event.target.value)}
            />
          </div>
        ) : null}

        {notice ? (
          <p role="status" className="text-[12.5px] text-success">
            {notice}
          </p>
        ) : null}
        {error ? (
          <p role="alert" className="text-[12.5px] text-destructive">
            {error}
          </p>
        ) : null}

        <Button type="submit" className="mt-1 h-10" disabled={busy}>
          {busy ? (isRegister ? 'Creating account…' : 'Signing in…') : isRegister ? 'Create owner account' : 'Sign in'}
        </Button>

        {!isRegister ? (
          <button
            type="button"
            onClick={() => switchView('reset')}
            className="mt-1 self-center text-[13px] text-muted-foreground hover:text-foreground"
          >
            Forgot password?
          </button>
        ) : null}
      </form>
    </GateLayout>
  )
}
