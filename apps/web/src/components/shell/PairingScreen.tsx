import { useState, type FormEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useDesk } from '@/state/desk'
import { Mark } from './Mark'

export function Gate() {
  const { connection, retry } = useDesk()
  if (connection === 'loading') {
    return (
      <section className="gate">
        <div className="gate-card">
          <Mark />
          <h1>Agent Desk</h1>
          <p>Connecting to the local server.</p>
        </div>
      </section>
    )
  }
  if (connection === 'down') {
    return (
      <section className="gate">
        <div className="gate-card">
          <Mark />
          <h1>Server is quiet</h1>
          <p>The desk could not reach the Hono process. Start it from the repo, then try this page again.</p>
          <Button type="button" onClick={retry}>
            Try again
          </Button>
          <p className="gate-status">bun run dev:server</p>
        </div>
      </section>
    )
  }
  return <PairingScreen />
}

function PairingScreen() {
  const { pair, pairingBusy, pairingError } = useDesk()
  const [code, setCode] = useState('')

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    if (!code.trim() || pairingBusy) return
    void pair(code)
  }

  return (
    <section className="gate">
      <div className="gate-card">
        <Mark />
        <h1>Pair this browser</h1>
        <p>
          Agent Desk runs on this computer. Type the one-time code printed in the server terminal. It works
          once, then the server prints the next one.
        </p>
        <form className="gate-form" onSubmit={onSubmit}>
          <label htmlFor="pairing-code">Pairing code</label>
          <Input
            id="pairing-code"
            value={code}
            autoFocus
            autoCapitalize="characters"
            autoComplete="off"
            spellCheck={false}
            placeholder="K7M-2QP"
            aria-invalid={pairingError ? true : undefined}
            onChange={(event) => setCode(formatCode(event.target.value))}
          />
          {pairingError ? <p className="gate-error">{pairingError}</p> : null}
          <Button type="submit" disabled={pairingBusy || normalize(code).length < 6}>
            {pairingBusy ? 'Pairing…' : 'Pair'}
          </Button>
        </form>
        <p className="gate-status">The local server is reachable.</p>
      </div>
    </section>
  )
}

function formatCode(value: string) {
  const raw = normalize(value).slice(0, 6)
  if (raw.length <= 3) return raw
  return `${raw.slice(0, 3)}-${raw.slice(3)}`
}

function normalize(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, '')
}
