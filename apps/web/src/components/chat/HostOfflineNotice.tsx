import { ServerOff } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatRelative } from '@/lib/time'
import { useTerminals } from '@/state/terminal-context'

/**
 * Shown inside the main vessel when the selected hub host is offline, so users clearly see why
 * chats/tools are unavailable and never see a sendable composer that would fail.
 */
export function HostOfflineNotice({ compact = false }: { compact?: boolean }) {
  const { current, select } = useTerminals()
  if (!current) return null
  const lastSeen = current.lastSeenAt ? `Last seen ${formatRelative(current.lastSeenAt)}` : 'Never connected'

  if (compact) {
    return (
      <div className="mx-auto w-full max-w-[760px] px-3 pb-3 sm:px-6">
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warning/25 bg-warning-subtle px-4 py-3 text-[13px] text-warning"
        >
          <span className="flex items-center gap-2">
            <ServerOff className="size-4 shrink-0" aria-hidden="true" />
            <span>{current.label} is offline. Messages cannot be sent until it reconnects.</span>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 bg-card text-foreground"
            onClick={() => select(null)}
          >
            Back to hosts
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-[440px] rounded-2xl border bg-card p-6 shadow-[0_1px_2px_rgb(0_0_0/0.04)]">
        <div className="flex size-10 items-center justify-center rounded-xl bg-warning-subtle text-warning ring-1 ring-inset ring-warning/20">
          <ServerOff className="size-5" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-base font-semibold tracking-tight">{current.label} is offline</h2>
        <p className="mt-1 text-[12.5px] text-muted-foreground tabular-nums">
          {[lastSeen, current.platform, current.version ? `v${current.version}` : ''].filter(Boolean).join(' · ')}
        </p>
        <p className="mt-3 text-[13.5px] leading-relaxed text-muted-foreground">
          Chats, files, and models live on that host machine. It cannot be reached right now, so history cannot be read
          and messages cannot be sent until it reconnects.
        </p>
        <div className="mt-4 rounded-xl border bg-shell p-3">
          <span className="block text-[11.5px] font-medium text-muted-foreground">
            On {current.label}, make sure the agent is running
          </span>
          <code className="mt-1 block font-mono text-[12px] text-foreground select-all">
            bun apps/server/src/index.ts terminal
          </code>
        </div>
        <div className="mt-5 flex items-center gap-2">
          <Button type="button" onClick={() => select(null)}>
            Back to hosts
          </Button>
        </div>
      </div>
    </div>
  )
}
