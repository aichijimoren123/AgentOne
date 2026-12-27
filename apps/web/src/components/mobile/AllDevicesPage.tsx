import { Monitor, ServerOff } from 'lucide-react'
import { PhoneSettingsSheet } from '@/components/settings/PhoneSettings'
import { MOBILE_SESSIONS_STATE, navigate, workspaceSessionsPath } from '@/hooks/use-hash-route'
import { useDeviceWorkspaces, type DeviceWorkspaces } from '@/hooks/use-device-workspaces'
import { useDeviceSheet } from '@/state/device-choice'
import { useTerminals } from '@/state/terminal-context'
import type { Terminal } from '@/types'
import { PhoneToolbar } from './PhoneToolbar'
import { WorkspaceRow } from './WorkspaceRow'

/**
 * A phone on a hub with no device open: All devices, every device's workspaces under its name. A workspace opens
 * its chats, and the device's name switches to that device alone. Before any device is bound, it offers to connect
 * one. There is no composer: a chat has to run on one device.
 */
export function AllDevicesPage() {
  const { terminals, requestedId, select } = useTerminals()
  const workspaces = useDeviceWorkspaces(terminals)
  const missingRequested = Boolean(requestedId && !terminals.some((item) => item.id === requestedId))

  return (
    <div
      data-hosts-layout="phone"
      style={{ viewTransitionName: 'phone-page' }}
      className="flex h-dvh flex-col overflow-hidden bg-grouped"
    >
      <PhoneToolbar />
      <main className="min-h-0 flex-1 overflow-y-auto pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]">
        <h1 className="sr-only">Workspaces</h1>
        {missingRequested ? (
          <div className="mx-4 mb-2 flex items-center gap-2 rounded-xl bg-warning-subtle px-3 py-3 text-subhead">
            <ServerOff className="size-4 shrink-0 text-warning" aria-hidden="true" />
            <span className="text-warning-strong">That host is no longer on this account.</span>
          </div>
        ) : null}

        {terminals.map((device) => (
          <DeviceSection
            key={device.id}
            device={device}
            workspaces={device.online ? workspaces[device.id] : undefined}
            onSelect={() => select(device.id)}
          />
        ))}

        {terminals.length === 0 ? (
          <div className="flex flex-col items-center px-8 pt-[22vh] text-center">
            <Monitor className="size-10 text-faint" aria-hidden="true" strokeWidth={1.5} />
            <h2 className="pt-4 text-title-3 font-semibold text-foreground">No devices yet</h2>
            <p className="pt-1 text-subhead text-muted-foreground">
              Chats run on your own computer. Connect one to start.
            </p>
            <button
              type="button"
              onClick={() => useDeviceSheet.getState().show('connect')}
              className="mt-6 h-11 rounded-full bg-accent-blue px-5 text-body font-medium text-white transition-colors select-none active:bg-accent-blue/80 active:duration-0"
            >
              Connect a Computer…
            </button>
          </div>
        ) : null}
      </main>
      <PhoneSettingsSheet />
    </div>
  )
}

function DeviceSection({
  device,
  workspaces,
  onSelect,
}: {
  device: Terminal
  workspaces: DeviceWorkspaces | undefined
  onSelect: () => void
}) {
  let note: string | null = null
  if (device.online) {
    if (!workspaces) note = 'Loading…'
    else if (workspaces.state === 'failed') note = 'Could not load this device’s workspaces.'
    else if (workspaces.projects.length === 0) note = 'No workspaces on this device yet.'
  }
  return (
    <section aria-label={device.label} className="pt-3">
      <h2 className="flex items-center pr-5">
        <button
          type="button"
          onClick={onSelect}
          className="flex min-h-11 min-w-0 flex-1 items-center gap-2 pl-5 text-left text-subhead font-normal text-muted-foreground transition-colors active:text-foreground active:duration-0"
        >
          <Monitor className="size-4 shrink-0" aria-hidden="true" strokeWidth={1.75} />
          <span className="truncate">{device.label}</span>
        </button>
        {device.online ? null : (
          <span className="flex shrink-0 items-center gap-1.5 pl-2 text-subhead font-normal text-muted-foreground">
            <span aria-hidden="true" className="size-2 rounded-full bg-status-offline" />
            Offline
          </span>
        )}
      </h2>
      {note ? <p className="px-5 py-3 text-subhead text-muted-foreground">{note}</p> : null}
      {workspaces?.state === 'ready' && workspaces.projects.length > 0 ? (
        <ul>
          {workspaces.projects.map((project) => (
            <WorkspaceRow
              key={project.id}
              project={project}
              count={workspaces.chats[project.id] ?? 0}
              onOpen={() => navigate(workspaceSessionsPath(project.id, device.id), { state: MOBILE_SESSIONS_STATE })}
            />
          ))}
        </ul>
      ) : null}
    </section>
  )
}
