import { useState } from 'react'
import { ChevronLeft, Laptop, MonitorSmartphone, Plus, type LucideIcon } from 'lucide-react'
import { Sheet } from '@/components/common/Sheet'
import { AddTerminalForm } from '@/components/terminals/AddTerminalForm'
import { useSheetHistory } from '@/hooks/use-sheet-history'
import { formatRelative } from '@/lib/time'
import { cn } from '@/lib/utils'
import { useDeviceSheet } from '@/state/device-choice'
import { useTerminals } from '@/state/terminal-context'
import type { Terminal } from '@/types'
import { PhoneCircleButton } from './phone-controls'
import { PhoneCheckRow, PhoneGroup, PhoneNavRow, PhonePage, PhoneSearchField } from './phone-form'

const ALL_LABEL = 'All devices'

/**
 * The phone's device picker (DESIGN.md → Phone → Devices): All devices, then each device under Online or Offline,
 * then Connect a Computer, which opens the bind command on a page of its own in the same sheet. Picking a device
 * swaps the page under the sheet for that device's workspaces; it is a filter, so it adds nothing to the history.
 */
export function DeviceSheet() {
  const { open, page, setPage, close } = useDeviceSheet()
  const { terminals, current, select } = useTerminals()
  const [query, setQuery] = useState('')
  const [wasOpen, setWasOpen] = useState(open)
  if (wasOpen !== open) {
    setWasOpen(open)
    if (open) setQuery('')
  }
  const history = useSheetHistory('deviceSheet', open, (depth) => {
    if (depth === 0) close()
    else if (depth === 1) setPage('list')
  })

  const needle = query.trim().toLowerCase()
  const matches = (label: string) => label.toLowerCase().includes(needle)
  const found = terminals.filter((item) => matches(item.label))
  const showAll = terminals.length > 0 && matches(ALL_LABEL)

  function choose(id: string | null) {
    history.leave(() => select(id))
  }

  function deviceGroup(title: string, devices: Terminal[]) {
    if (devices.length === 0) return null
    return (
      <PhoneGroup title={title}>
        {devices.map((device) => (
          <PhoneCheckRow
            key={device.id}
            leading={<Tile icon={Laptop} />}
            title={device.label}
            subtitle={<DeviceStatus device={device} />}
            selected={device.id === current?.id}
            onClick={() => choose(device.id)}
          />
        ))}
      </PhoneGroup>
    )
  }

  const connecting = page === 'connect'
  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
      title={connecting ? 'Connect a Computer' : 'Devices'}
      surface="grouped"
      pageKey={page}
      pageDirection={connecting ? 'forward' : 'back'}
      leading={
        // With no devices the sheet opens on this page: there is no list to go back to, so it keeps Close.
        connecting && terminals.length > 0 ? (
          <PhoneCircleButton label="Back" onClick={history.back}>
            <ChevronLeft className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
        ) : undefined
      }
      header={
        connecting ? undefined : <PhoneSearchField value={query} onChange={setQuery} placeholder="Search devices" />
      }
    >
      <PhonePage>
        {connecting ? (
          <>
            <p className="px-1 pt-2 pb-4 text-subhead text-muted-foreground">
              Run this one-time command on the computer. Its chats stay on that machine.
            </p>
            <AddTerminalForm onAdded={(device) => choose(device.id)} />
          </>
        ) : (
          <>
            {showAll ? (
              <PhoneGroup label={ALL_LABEL}>
                <PhoneCheckRow
                  leading={<Tile icon={MonitorSmartphone} blue />}
                  title={ALL_LABEL}
                  selected={current === null}
                  onClick={() => choose(null)}
                />
              </PhoneGroup>
            ) : null}
            {deviceGroup(
              'Online',
              found.filter((item) => item.online),
            )}
            {deviceGroup(
              'Offline',
              found.filter((item) => !item.online),
            )}
            {needle && !showAll && found.length === 0 ? (
              <p className="py-6 text-center text-subhead text-muted-foreground">No matching devices</p>
            ) : null}
            {needle ? null : (
              <PhoneGroup label="Connect">
                <PhoneNavRow
                  leading={<Tile icon={Plus} blue />}
                  title={<span className="text-accent-blue">Connect a Computer…</span>}
                  onClick={() => {
                    history.pushPage()
                    setPage('connect')
                  }}
                />
              </PhoneGroup>
            )}
          </>
        )}
      </PhonePage>
    </Sheet>
  )
}

/** A row's icon on a 32px tile, blue for the rows that are not a device. */
function Tile({ icon: Icon, blue }: { icon: LucideIcon; blue?: boolean }) {
  return (
    <span
      className={cn(
        'flex size-8 items-center justify-center rounded-lg',
        blue ? 'bg-accent-blue-subtle text-accent-blue' : 'bg-control-fill text-muted-foreground',
      )}
    >
      <Icon className="size-[18px]" strokeWidth={1.75} aria-hidden="true" />
    </span>
  )
}

function DeviceStatus({ device }: { device: Terminal }) {
  return (
    <span className="flex items-center gap-1.5">
      <span
        aria-hidden="true"
        className={cn('size-2 shrink-0 rounded-full', device.online ? 'bg-success' : 'bg-status-offline')}
      />
      {device.online ? 'Online' : lastSeen(device)}
    </span>
  )
}

function lastSeen(device: Terminal) {
  return device.lastSeenAt ? `Last seen ${formatRelative(device.lastSeenAt)}` : 'Never connected'
}
