import { useEffect, useRef, type ReactNode } from 'react'
import { ArrowLeft } from 'lucide-react'
import { ChatHeader } from '@/components/chat/ChatHeader'
import { ChatView } from '@/components/chat/ChatView'
import { HostOfflineNotice } from '@/components/chat/HostOfflineNotice'
import { IconButton } from '@/components/common/IconButton'
import { PluginsPage } from '@/components/plugins/PluginsPage'
import { CodeReviewView } from '@/components/review/CodeReviewView'
import { SidePanel } from '@/components/side-panel/SidePanel'
import { Sidebar } from '@/components/sidebar/Sidebar'
import { backToMobileList, useHashRoute } from '@/hooks/use-hash-route'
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
 * Phone layout: one full-screen page. The session list is the workspace, a chat is pushed on top
 * of it, and review, plugins, and the side panel are pages too — not a sidebar drawer over the chat.
 */
export function MobileShell({ searchOpen, onSearchOpenChange, panelOpen, onPanelOpenChange }: MobileShellProps) {
  const route = useHashRoute()
  const { projects, activeSession, newChatProject } = useChat()
  const { hub, current } = useTerminals()
  const hostOffline = hub && current !== null && !current.online
  const project =
    (activeSession ? projects.find((item) => item.id === activeSession.projectId) : null) ?? newChatProject
  const thread = route.name === 'chat' && Boolean(route.sessionId || route.compose)
  const screen = route.name === 'review' ? 'review' : route.name === 'plugins' ? 'plugins' : thread ? 'thread' : 'list'
  const pageRef = useRef<HTMLDivElement>(null)
  const firstScreen = useRef(true)

  useEffect(() => {
    if (firstScreen.current) {
      firstScreen.current = false
      return
    }
    const active = document.activeElement
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return
    pageRef.current?.focus()
  }, [screen])

  let page: ReactNode
  if (screen === 'list') {
    page = (
      <Sidebar
        stack
        className="h-full"
        searchOpen={searchOpen}
        onSearchOpenChange={onSearchOpenChange}
        onCollapse={() => {}}
        onNavigate={() => {}}
      />
    )
  } else if (screen === 'review') {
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
      <main className="flex h-full min-h-0 flex-col">
        <ChatHeader
          onBack={backToMobileList}
          sidebarOpen={false}
          onOpenSidebar={() => {}}
          panelOpen={false}
          onTogglePanel={() => onPanelOpenChange(true)}
        />
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
          <OfflineBanner />
          <ChatView />
        </div>
      </main>
    )
  }

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-shell">
      <div
        ref={pageRef}
        tabIndex={-1}
        data-mobile-screen={screen}
        style={{ viewTransitionName: 'vessel' }}
        className="flex min-h-0 flex-1 flex-col outline-none"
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
