import { ChevronDown } from 'lucide-react'
import { useDeviceSheet } from '@/state/device-choice'
import { useTerminals } from '@/state/terminal-context'

/**
 * Beside the account avatar: the device whose workspaces are listed, or All devices. A tap opens the Devices sheet.
 * Nothing on a standalone desk, which has only itself, or before a device is connected.
 */
export function DevicePicker() {
  const { hub, terminals, current } = useTerminals()
  if (!hub || terminals.length === 0) return null
  const label = current?.label ?? 'All devices'
  const offline = current !== null && !current.online
  return (
    <button
      type="button"
      data-device-picker=""
      aria-haspopup="dialog"
      aria-label={`Device: ${label}${offline ? ', offline' : ''}`}
      onClick={() => useDeviceSheet.getState().show()}
      className="flex h-11 min-w-0 items-center gap-1.5 rounded-full border border-border bg-card pr-3 pl-4 text-body font-medium text-foreground transition-colors select-none active:bg-foreground/12 active:duration-0"
    >
      {offline ? <span aria-hidden="true" className="size-2 shrink-0 rounded-full bg-status-offline" /> : null}
      <span className="truncate">{label}</span>
      <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  )
}
