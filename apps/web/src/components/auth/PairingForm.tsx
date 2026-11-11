import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatCode, isCompleteCode } from '@/lib/one-time-code'
import { useAuth } from '@/state/auth-context'
import { GateLayout } from './GateLayout'

export function PairingForm() {
  const { pair, pairing } = useAuth()
  const [code, setCode] = useState('')
  const complete = isCompleteCode(code)

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!complete || pairing.busy) return
    void pair(code)
  }

  return (
    <GateLayout
      title="Pair this browser"
      description="Agent Desk runs on this computer. Enter the one-time code printed in the server terminal."
    >
      <form className="mt-6 flex flex-col gap-2" onSubmit={onSubmit}>
        <Label htmlFor="pairing-code">
          Pairing code
        </Label>
        <Input
          id="pairing-code"
          value={code}
          autoFocus
          autoCapitalize="characters"
          autoComplete="one-time-code"
          spellCheck={false}
          placeholder="K7M-2QP"
          aria-invalid={pairing.error ? true : undefined}
          aria-describedby={pairing.error ? 'pairing-error' : undefined}
          className="h-10 font-mono text-base tracking-[0.18em]"
          onChange={(event) => setCode(formatCode(event.target.value))}
        />
        {pairing.error ? (
          <p id="pairing-error" role="alert" className="text-[13px] text-destructive">
            {pairing.error}
          </p>
        ) : null}
        <Button type="submit" className="mt-2 h-10" disabled={!complete || pairing.busy}>
          {pairing.busy ? 'Pairing…' : 'Pair'}
        </Button>
      </form>
    </GateLayout>
  )
}
