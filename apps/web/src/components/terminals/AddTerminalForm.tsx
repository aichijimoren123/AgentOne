import { useState, type FormEvent } from 'react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { joinCommand } from '@/lib/join-command'
import { formatCode, isCompleteCode } from '@/lib/one-time-code'
import { useTerminals } from '@/state/terminal-context'
import type { Terminal } from '@/types'

/**
 * Approves a terminal by the code its own screen shows after `terminal join`. Seeing that code is
 * the proof that the person here can use that machine.
 */
export function AddTerminalForm({
  onAdded,
  autoFocus,
}: {
  onAdded?: (terminal: Terminal) => void
  autoFocus?: boolean
}) {
  const { refresh, select } = useTerminals()
  const [code, setCode] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const complete = isCompleteCode(code)

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!complete || busy) return
    setBusy(true)
    setError(null)
    try {
      const terminal = await api.addTerminal(code)
      setCode('')
      select(terminal.id)
      await refresh()
      onAdded?.(terminal)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not add that terminal.'))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form className="flex flex-col gap-2" onSubmit={submit}>
      <p className="text-[12px] leading-relaxed text-muted-foreground">
        On the machine to add, run{' '}
        <code className="font-mono text-[12px] break-all text-foreground select-all">{joinCommand()}</code>, then enter
        the code it shows.
      </p>
      <Label htmlFor="terminal-code" className="mt-2">
        Code from the terminal
      </Label>
      <Input
        id="terminal-code"
        value={code}
        autoFocus={autoFocus}
        autoCapitalize="characters"
        autoComplete="one-time-code"
        spellCheck={false}
        placeholder="K7M-2QP"
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? 'terminal-code-error' : undefined}
        className="h-10 font-mono text-base tracking-[0.18em]"
        onChange={(event) => setCode(formatCode(event.target.value))}
      />
      {error ? (
        <p id="terminal-code-error" role="alert" className="text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="mt-2 h-10" disabled={!complete || busy}>
        {busy ? 'Adding…' : 'Add terminal'}
      </Button>
    </form>
  )
}
