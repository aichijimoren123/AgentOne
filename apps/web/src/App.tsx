import { Suspense, useEffect } from 'react'
import { AdminConfirmProvider } from '@/components/admin/AdminConfirmProvider'
import { AuthGate } from '@/components/auth/AuthGate'
import { HostsPage } from '@/components/hosts/HostsPage'
import { AllDevicesPage } from '@/components/mobile/AllDevicesPage'
import { DeviceSheet } from '@/components/mobile/DeviceSheet'
import { SettingsDialog, SettingsPage } from '@/components/settings/SettingsPage'
import { useHashRoute } from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import { lazyNamed, whenIdle } from '@/lib/lazy'
import { AuthProvider } from '@/state/AuthProvider'
import { ChatProvider } from '@/state/ChatProvider'
import { EventsProvider } from '@/state/EventsProvider'
import { TerminalProvider } from '@/state/TerminalProvider'
import { useTerminals } from '@/state/terminal-context'

// The chat workspace (side panel, diffs, terminal, Markdown, highlighting) is most of the app's code.
// Sign-in and the hub's host list don't need it, so it loads on its own.
const AppShell = lazyNamed(() => import('@/components/layout/AppShell'), 'AppShell')

export function Workspace() {
  const { hub } = useTerminals()
  const isPhone = useMediaQuery('(max-width: 767px)')
  return (
    <>
      <WorkspacePage />
      {/* Above the open device, so the sheet stays to slide away while the device under it is swapped. */}
      {hub && isPhone ? <DeviceSheet /> : null}
    </>
  )
}

function WorkspacePage() {
  const { hub, current } = useTerminals()
  const route = useHashRoute()
  const isPhone = useMediaQuery('(max-width: 767px)')
  const hubShell = hub && !current

  // From the host list, opening a host is the likely next step: fetch the workspace while idle.
  useEffect(() => (hubShell ? whenIdle(() => void AppShell.preload().catch(() => {})) : undefined), [hubShell])

  // The hub shell (host list, hub settings) runs without a <ChatProvider>: chat notices
  // live in AppShell, which only mounts once a host is open.
  if (hubShell) {
    if (isPhone) {
      if (route.name === 'settings') return <SettingsPage section={route.section} />
      // A phone opens on the device last picked (TerminalProvider); this is All devices, or none bound yet.
      return <AllDevicesPage />
    }
    // Desktop keeps the host list, with Settings as a dialog over it.
    return (
      <>
        <HostsPage />
        <SettingsDialog open={route.name === 'settings'} section={route.name === 'settings' ? route.section : null} />
      </>
    )
  }

  return (
    <ChatProvider key={current?.id ?? 'desk'}>
      <Suspense fallback={<div className="h-full bg-background" />}>
        <AppShell />
      </Suspense>
    </ChatProvider>
  )
}

export default function App() {
  return (
    <AuthProvider>
      <AdminConfirmProvider>
        <AuthGate>
          <TerminalProvider>
            <EventsProvider>
              <Workspace />
            </EventsProvider>
          </TerminalProvider>
        </AuthGate>
      </AdminConfirmProvider>
    </AuthProvider>
  )
}
