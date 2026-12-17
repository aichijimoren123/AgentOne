import { LoaderCircle } from 'lucide-react'
import type { DeviceFlowView } from './github-device'

/** The code itself: Title 3, monospace, opened up so it reads at arm's length. */
export function DeviceCodeText({ code }: { code: string }) {
  return (
    <span
      aria-label={`Code ${code}`}
      className="font-mono text-title-3 font-semibold tracking-[0.18em] text-foreground"
    >
      {code}
    </span>
  )
}

/** The line under the code while the flow runs: waiting, expired, denied, or the error. */
export function DeviceFlowNote({ view }: { view: DeviceFlowView }) {
  if (view.state === 'waiting') {
    return (
      <span className="flex items-center gap-1.5">
        <LoaderCircle className="size-3.5 animate-spin" aria-hidden="true" />
        {view.expiresIn !== null ? `Waiting for GitHub · ${view.expiresIn}s` : 'Waiting for GitHub…'}
      </span>
    )
  }
  if (view.state === 'expired') return <>The code expired.</>
  if (view.state === 'denied') return <>Authorization was declined.</>
  if (view.state === 'error') return <span className="text-destructive">{view.error ?? 'Could not connect.'}</span>
  return null
}
