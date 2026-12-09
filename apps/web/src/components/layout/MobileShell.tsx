import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { ChatHeader } from '@/components/chat/ChatHeader'
import { ChatView } from '@/components/chat/ChatView'
import { HostOfflineNotice } from '@/components/chat/HostOfflineNotice'
import { IconButton } from '@/components/common/IconButton'
import { PhoneHostSidebar } from '@/components/mobile/PhoneHostSidebar'
import { PluginsPage } from '@/components/plugins/PluginsPage'
import { CodeReviewView } from '@/components/review/CodeReviewView'
import { SidePanel } from '@/components/side-panel/SidePanel'
import { backToMobileList, navigate, newChatRoutePath, useHashRoute, type Route } from '@/hooks/use-hash-route'
import { currentTerminal } from '@/api/endpoints'
import { useChat } from '@/state/chat-context'
import { useTerminals } from '@/state/terminal-context'
import { Toast } from './Toast'
import { OfflineBanner } from '@/components/terminals/TerminalSwitcher'

type MobileShellProps = {
  searchOpen: boolean
  onSearchOpenChange: (open: boolean) => void
  panelOpen: boolean
  onPanelOpenChange: (open: boolean) => void
}

/**
 * Phone layout, two levels. The host list lives outside this shell. Here the conversation fills
 * the screen and a sidebar covers the left ~80%. Entering a host opens that sidebar. A session
 * closes it; the menu button opens it again. Review, plugins, and the side panel are still pages.
 */
export function MobileShell({ searchOpen, onSearchOpenChange, panelOpen, onPanelOpenChange }: MobileShellProps) {
  const route = useHashRoute()
  const { projects, activeSession, newChatProject, startNewChat } = useChat()
  const { hub, current } = useTerminals()
  const hostOffline = hub && current !== null && !current.online
  const project =
    (activeSession ? projects.find((item) => item.id === activeSession.projectId) : null) ?? newChatProject
  const thread = route.name === 'chat' && Boolean(route.sessionId || route.compose)
  const screen = route.name === 'review' ? 'review' : route.name === 'plugins' ? 'plugins' : thread ? 'thread' : 'host'
  const surfaceKey = phoneSurfaceKey(route)
  const [sidebarOpen, setSidebarOpen] = useState(() => sidebarDefault(route))
  const [seenSurface, setSeenSurface] = useState(surfaceKey)
  if (seenSurface !== surfaceKey) {
    setSeenSurface(surfaceKey)
    setSidebarOpen(sidebarDefault(route))
  }

  const pageRef = useRef<HTMLDivElement>(null)
  const openSidebarRef = useRef<HTMLButtonElement>(null)
  const firstScreen = useRef(true)
  const setSidebar = useCallback((next: boolean | ((open: boolean) => boolean)) => {
    setSidebarOpen((current) => {
      const resolved = typeof next === 'function' ? next(current) : next
      if (!resolved) requestAnimationFrame(() => openSidebarRef.current?.focus())
      return resolved
    })
  }, [])

  useEffect(() => {
    if (firstScreen.current) {
      firstScreen.current = false
      return
    }
    const active = document.activeElement
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return
    pageRef.current?.focus()
  }, [screen])

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
      if (event.key.toLowerCase() !== 'b' || route.name === 'settings') return
      event.preventDefault()
      if (screen === 'review' || screen === 'plugins') backToMobileList()
      else setSidebar((open) => !open)
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [route.name, screen, setSidebar])

  function openNewChat() {
    startNewChat()
    const terminalId = route.name === 'chat' ? (route.hostId ?? currentTerminal()) : currentTerminal()
    navigate(newChatRoutePath(terminalId), { replace: true, state: history.state, transition: false })
    setSidebar(false)
  }

  let page: ReactNode
  if (screen === 'review') {
    page = (
      <MobilePage title="Code review" onBack={backToMobileList}>
        {hostOffline ? <HostOfflineNotice /> : <CodeReviewView />}
      </MobilePage>
    )
  } else if (screen === 'plugins' && route.name === 'plugins') {
    page = (
      <MobilePage title="Plugins" onBack={backToMobileList}>
        {hostOffline ? <HostOfflineNotice /> : <PluginsPage tab={route.tab} />}
      </MobilePage>
    )
  } else {
    page = (
      <div className="relative flex h-full min-h-0 flex-col">
        <div inert={sidebarOpen ? true : undefined} className="flex min-h-0 flex-1 flex-col">
          <main className="flex h-full min-h-0 flex-col">
            <ChatHeader
              phone
              sidebarOpen={false}
              openSidebarRef={openSidebarRef}
              onOpenSidebar={() => setSidebar(true)}
              onNewChat={openNewChat}
              panelOpen={false}
              onTogglePanel={() => onPanelOpenChange(true)}
            />
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
              <OfflineBanner />
              <ChatView />
            </div>
          </main>
        </div>
        <PhoneHostSidebar
          open={sidebarOpen}
          onClose={() => setSidebar(false)}
          searchOpen={searchOpen}
          onSearchOpenChange={onSearchOpenChange}
        />
      </div>
    )
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-shell">
      <div
        ref={pageRef}
        tabIndex={-1}
        data-mobile-screen={screen}
        data-phone-sidebar-open={
          screen === 'host' || screen === 'thread' ? (sidebarOpen ? 'true' : 'false') : undefined
        }
        style={{ viewTransitionName: 'vessel' }}
        className="relative flex min-h-0 flex-1 flex-col outline-none"
      >
        {page}
      </div>
      {panelOpen ? (
        <div className="fixed inset-0 z-40 flex flex-col bg-shell pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]">
          <SidePanel
            className="h-full w-full"
            project={project}
            isDesktop={false}
            onCollapse={() => onPanelOpenChange(false)}
          />
        </div>
      ) : null}
      <Toast />
    </div>
  )
}

function phoneSurfaceKey(route: Route) {
  if (route.name !== 'chat') return route.name
  const host = route.hostId ?? ''
  if (route.sessionId) return `thread:${host}:${route.sessionId}`
  if (route.compose) return `thread:${host}:new`
  return `host:${host}`
}

function sidebarDefault(route: Route) {
  return route.name === 'chat' && !route.sessionId && !route.compose
}

function MobilePage({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-12 shrink-0 items-center gap-1 px-1.5 pt-[env(safe-area-inset-top,0px)]">
        <IconButton label="Back" data-touch-icon="" className="touch:size-11" onClick={onBack}>
          <ArrowLeft />
        </IconButton>
        <span className="min-w-0 truncate px-1 text-sm font-medium text-foreground">{title}</span>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">{children}</div>
    </div>
  )
}
