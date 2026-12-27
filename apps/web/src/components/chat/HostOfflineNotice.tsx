import { useContext } from 'react'
import { ServerOff } from 'lucide-react'
import { PhoneSheetNavContext } from '@/components/settings/phone-sheet-nav'
import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/use-media-query'
import { formatRelative } from '@/lib/time'
import { useDeviceSheet } from '@/state/device-choice'
import { useTerminals } from '@/state/terminal-context'

/**
 * Shown inside the main vessel when the selected hub host is offline, so users clearly see why
 * chats/tools are unavailable and never see a sendable composer that would fail.
 */
export function HostOfflineNotice({ compact = false }: { compact?: boolean }) {
  const { current, select } = useTerminals()
  const isPhone = useMediaQuery('(max-width: 767px)')
  const settings = useContext(PhoneSheetNavContext)
  if (!current) return null
  // A phone has no host list to go back to: it picks another device in the sheet, once Settings is out of the way.
  const pickDevice = () => useDeviceSheet.getState().show()
  const leave = () => {
    if (!isPhone) select(null)
    else if (settings) settings.leave(pickDevice)
    else pickDevice()
  }
  const leaveLabel = isPhone ? 'Choose another device' : 'Back to hosts'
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
          <Button type="button" variant="outline" size="sm" className="h-7 bg-card text-foreground" onClick={leave}>
            {leaveLabel}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 items-center justify-center px-4 py-10">
      <div className="w-full max-w-[440px] rounded-2xl border bg-card p-6 shadow-(--shadow-subtle)">
        <div className="flex size-10 items-center justify-center rounded-xl bg-warning-subtle text-warning ring-1 ring-inset ring-warning/20">
          <ServerOff className="size-5" aria-hidden="true" />
        </div>
        <h2 className="mt-4 text-base font-semibold tracking-tight">{current.label} is offline</h2>
        <p className="mt-1 text-[12px] text-muted-foreground tabular-nums">
          {[lastSeen, current.platform, current.version ? `v${current.version}` : ''].filter(Boolean).join(' · ')}
        </p>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          Chats, files, and models live on that host machine. It cannot be reached right now, so history cannot be read
          and messages cannot be sent until it reconnects.
        </p>
        <div className="mt-4 rounded-xl border bg-shell p-3">
          <span className="block text-[12px] font-medium text-muted-foreground">
            On {current.label}, make sure the agent is running
          </span>
          <code className="mt-1 block font-mono text-[12px] text-foreground select-all">
            bun apps/server/src/index.ts terminal
          </code>
        </div>
        <div className="mt-5 flex items-center gap-2">
          <Button type="button" onClick={leave}>
            {leaveLabel}
          </Button>
        </div>
      </div>
    </div>
  )
}
