import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Check, Copy, Loader2, RefreshCw } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatCode, isCompleteCode } from '@/lib/one-time-code'
import { useTerminals } from '@/state/terminal-context'
import type { BindCode, Terminal } from '@/types'

/**
 * Hub-initiated host binding (`--code`): generates a short-lived one-time bind code and CLI
 * command for the target machine, then watches for that machine to appear in the host list.
 */
export function AddTerminalForm({
  onAdded,
  autoFocus,
}: {
  onAdded?: (terminal: Terminal) => void
  autoFocus?: boolean
}) {
  const { terminals, refresh } = useTerminals()
  const [label, setLabel] = useState('')
  const [bindCode, setBindCode] = useState<BindCode | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [copied, setCopied] = useState(false)
  const [now, setNow] = useState(() => Date.now())
  const [showLegacy, setShowLegacy] = useState(false)
  const [legacyCode, setLegacyCode] = useState('')
  const [legacyBusy, setLegacyBusy] = useState(false)
  const [legacyError, setLegacyError] = useState<string | null>(null)

  const initialIdsRef = useRef<Set<string> | null>(null)
  if (initialIdsRef.current === null) {
    initialIdsRef.current = new Set(terminals.map((item) => item.id))
  }
  const onAddedRef = useRef(onAdded)
  useEffect(() => {
    onAddedRef.current = onAdded
  }, [onAdded])

  const generate = useCallback(async (customLabel?: string) => {
    setLoading(true)
    setError(null)
    setCopied(false)
    try {
      const next = await api.createBindCode(customLabel)
      setBindCode(next)
      setNow(Date.now())
    } catch (reason) {
      setError(errorMessage(reason, 'Could not generate a bind code.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    void generate()
  }, [generate])

  useEffect(() => {
    if (!bindCode) return
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [bindCode])

  useEffect(() => {
    const added = terminals.find((item) => !initialIdsRef.current?.has(item.id))
    if (added) onAddedRef.current?.(added)
  }, [terminals])

  const secondsLeft = bindCode ? Math.max(0, Math.ceil((bindCode.expiresAt - now) / 1000)) : 0
  const expired = bindCode !== null && secondsLeft === 0

  async function copyCommand() {
    if (!bindCode) return
    try {
      await navigator.clipboard.writeText(bindCode.command)
      setCopied(true)
      setTimeout(() => setCopied(false), 1800)
    } catch {
      // Command remains selectable if clipboard access is denied.
    }
  }

  async function submitLegacy(event: FormEvent) {
    event.preventDefault()
    if (!isCompleteCode(legacyCode) || legacyBusy) return
    setLegacyBusy(true)
    setLegacyError(null)
    try {
      const terminal = await api.addTerminal(legacyCode)
      setLegacyCode('')
      await refresh()
      onAddedRef.current?.(terminal)
    } catch (reason) {
      setLegacyError(errorMessage(reason, 'Could not add that host.'))
    } finally {
      setLegacyBusy(false)
    }
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1 grid gap-1.5">
          <Label htmlFor="host-bind-label" className="text-[12.5px] text-muted-foreground">
            Host name (optional)
          </Label>
          <Input
            id="host-bind-label"
            value={label}
            autoFocus={autoFocus}
            placeholder="Use machine hostname"
            onChange={(event) => setLabel(event.target.value)}
          />
        </div>
        <Button
          type="button"
          variant="outline"
          disabled={loading}
          onClick={() => void generate(label)}
          className="h-8 shrink-0 gap-1.5 touch:h-11"
        >
          <RefreshCw className={loading ? 'size-3.5 animate-spin' : 'size-3.5'} aria-hidden="true" />
          New code
        </Button>
      </div>

      {error ? (
        <p role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      ) : bindCode ? (
        <div className="rounded-xl border bg-shell p-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-muted-foreground">Bind code</span>
              <code className="rounded-md bg-card px-2 py-0.5 font-mono text-[13px] font-semibold tracking-[0.12em] text-foreground ring-1 ring-inset ring-border">
                {bindCode.code}
              </code>
            </div>
            <span
              className={
                expired ? 'text-[12px] text-destructive tabular-nums' : 'text-[12px] text-muted-foreground tabular-nums'
              }
            >
              {expired ? 'Expired — generate a new code' : `Expires in ${formatCountdown(secondsLeft)}`}
            </span>
          </div>

          <div className="mt-3 rounded-lg border bg-card p-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11.5px] font-medium text-muted-foreground">1. Run on the host machine</span>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-6 gap-1 px-2 text-[11.5px] touch:h-11 touch:px-3 touch:text-[13px]"
                onClick={() => void copyCommand()}
              >
                {copied ? <Check className="size-3 text-success" /> : <Copy className="size-3" />}
                {copied ? 'Copied' : 'Copy'}
              </Button>
            </div>
            <code className="mt-1 block font-mono text-[12px] leading-relaxed break-all text-foreground select-all">
              {bindCode.command}
            </code>
          </div>

          <div className="mt-2.5 rounded-lg border bg-card p-2.5">
            <span className="block text-[11.5px] font-medium text-muted-foreground">
              2. Start the host agent (reconnects automatically)
            </span>
            <code className="mt-1 block font-mono text-[12px] text-foreground select-all">
              bun apps/server/src/index.ts terminal
            </code>
          </div>

          {!expired ? (
            <p className="mt-2.5 flex items-center gap-1.5 text-[12px] text-muted-foreground">
              <Loader2 className="size-3.5 animate-spin text-accent-blue" aria-hidden="true" />
              Waiting for the host to run this command…
            </p>
          ) : null}
        </div>
      ) : (
        <div className="flex items-center gap-2 rounded-xl border bg-shell p-4 text-[13px] text-muted-foreground">
          <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          Generating bind code…
        </div>
      )}

      <div className="border-t pt-2.5">
        {!showLegacy ? (
          <button
            type="button"
            onClick={() => setShowLegacy(true)}
            className="text-[12px] text-muted-foreground hover:text-foreground"
          >
            Running <code className="font-mono">terminal join</code> without <code className="font-mono">--code</code>?
          </button>
        ) : (
          <form className="flex flex-col gap-2" onSubmit={submitLegacy}>
            <Label htmlFor="legacy-terminal-code" className="text-[12px] text-muted-foreground">
              Fallback: code printed by <code className="font-mono">terminal join</code>
            </Label>
            <div className="flex gap-2">
              <Input
                id="legacy-terminal-code"
                value={legacyCode}
                autoCapitalize="characters"
                autoComplete="one-time-code"
                spellCheck={false}
                placeholder="K7M-2QP"
                className="h-9 font-mono tracking-[0.16em]"
                onChange={(event) => setLegacyCode(formatCode(event.target.value))}
              />
              <Button
                type="submit"
                variant="outline"
                className="h-9 shrink-0"
                disabled={!isCompleteCode(legacyCode) || legacyBusy}
              >
                {legacyBusy ? 'Binding…' : 'Confirm'}
              </Button>
            </div>
            {legacyError ? (
              <p role="alert" className="text-[12px] text-destructive">
                {legacyError}
              </p>
            ) : null}
          </form>
        )}
      </div>
    </div>
  )
}

function formatCountdown(totalSeconds: number) {
  const minutes = Math.floor(totalSeconds / 60)
  const seconds = totalSeconds % 60
  return `${minutes}:${String(seconds).padStart(2, '0')}`
}
