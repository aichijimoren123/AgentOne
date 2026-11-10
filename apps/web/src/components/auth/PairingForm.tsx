import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/state/auth-context'
import { GateLayout } from './GateLayout'

const CODE_LENGTH = 6

export function PairingForm() {
  const { pair, pairing } = useAuth()
  const [code, setCode] = useState('')
  const complete = normalizeCode(code).length === CODE_LENGTH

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
        <label htmlFor="pairing-code" className="text-sm font-medium">
          Pairing code
        </label>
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
          <p id="pairing-error" role="alert" className="text-sm text-destructive">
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

function normalizeCode(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH)
}

function formatCode(value: string) {
  const raw = normalizeCode(value)
  return raw.length <= 3 ? raw : `${raw.slice(0, 3)}-${raw.slice(3)}`
}
