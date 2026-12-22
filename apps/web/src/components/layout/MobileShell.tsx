import { useEffect, useRef, type ReactNode } from 'react'
import { Drawer } from '@base-ui/react/drawer'
import { ArrowLeft } from 'lucide-react'
import { ChatView } from '@/components/chat/ChatView'
import { HostOfflineNotice } from '@/components/chat/HostOfflineNotice'
import { IconButton } from '@/components/common/IconButton'
import { PluginsPage } from '@/components/plugins/PluginsPage'
import { CodeReviewView } from '@/components/review/CodeReviewView'
import { SidePanel } from '@/components/side-panel/SidePanel'
import { MobileSessionList } from '@/components/mobile/MobileSessionList'
import { MobileWorkspaces } from '@/components/mobile/MobileWorkspaces'
import { PhoneChatBar } from '@/components/mobile/PhoneChatBar'
import { PhoneNewChatBar } from '@/components/mobile/PhoneNewChat'
import { PhonePullRequestPage } from '@/components/pull-request/PhonePullRequestPage'
import { PhoneSettingsSheet } from '@/components/settings/PhoneSettings'
import { backFromPullRequest, backToMobileList, useHashRoute } from '@/hooks/use-hash-route'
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

/** History state key for the entry the phone side panel pushes over its chat. */
const PANEL_STATE = 'mobilePanel'

function panelEntry() {
  return Boolean((history.state as Record<string, unknown> | null)?.[PANEL_STATE])
}

/**
 * Phone layout: one full-screen page. A host opens its workspaces, a workspace opens its sessions,
 * and a chat is pushed on top of those. Review, plugins, and the side panel are pages too.
 */
export function MobileShell({ searchOpen, onSearchOpenChange, panelOpen, onPanelOpenChange }: MobileShellProps) {
  const route = useHashRoute()
  const { projects, activeSession, newChatProject } = useChat()
  const { hub, current } = useTerminals()
  const hostOffline = hub && current !== null && !current.online
  const project =
    (activeSession ? projects.find((item) => item.id === activeSession.projectId) : null) ?? newChatProject
  const thread = route.name === 'chat' && Boolean(route.sessionId || route.compose)
  const sessions = route.name === 'chat' && Boolean(route.projectId) && !thread
  const screen =
    route.name === 'review'
      ? 'review'
      : route.name === 'plugins'
        ? 'plugins'
        : thread
          ? 'thread'
          : sessions
            ? 'sessions'
            : 'workspaces'
  const pageRef = useRef<HTMLDivElement>(null)
  const firstScreen = useRef(true)

  useEffect(() => {
    if (firstScreen.current) {
      firstScreen.current = false
      return
    }
    const active = document.activeElement
    if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return
    pageRef.current?.focus({ preventScroll: true })
  }, [screen])

  // The side panel is a page pushed over the chat, so it takes a history entry of its own: the system
  // Back (an iOS edge swipe, Android's Back) closes it and leaves the chat on screen. It only belongs
  // to a chat; on any other page it closes, so it never covers the session list.
  useEffect(() => {
    if (!panelOpen) return
    if (screen !== 'thread') {
      onPanelOpenChange(false)
      return
    }
    if (!panelEntry()) history.pushState({ ...history.state, [PANEL_STATE]: true }, '', location.href)
    const onPop = () => {
      if (!panelEntry()) onPanelOpenChange(false)
    }
    window.addEventListener('popstate', onPop)
    return () => window.removeEventListener('popstate', onPop)
  }, [panelOpen, screen, onPanelOpenChange])

  // Closed by its Back button or a shortcut rather than by the system Back: drop the entry it pushed.
  const panelWasOpen = useRef(false)
  useEffect(() => {
    if (panelWasOpen.current && !panelOpen && panelEntry()) history.back()
    panelWasOpen.current = panelOpen
  }, [panelOpen])

  const closePanel = () => onPanelOpenChange(false)
  const toolsOpen = panelOpen && screen === 'thread'

  let page: ReactNode
  if (screen === 'sessions') {
    page = <MobileSessionList searchOpen={searchOpen} onSearchOpenChange={onSearchOpenChange} />
  } else if (screen === 'workspaces') {
    page = <MobileWorkspaces searchOpen={searchOpen} onSearchOpenChange={onSearchOpenChange} />
  } else if (screen === 'review') {
    page = (
      <MobilePage title="Code review" onBack={backToMobileList}>
        {hostOffline ? <HostOfflineNotice /> : <CodeReviewView />}
      </MobilePage>
    )
  } else if (screen === 'plugins' && route.name === 'plugins') {
    page = (
      <MobilePage title="Plugins" onBack={backToMobileList}>
        {hostOffline ? <HostOfflineNotice /> : <PluginsPage tab={route.tab} pluginName={route.pluginName} />}
      </MobilePage>
    )
  } else {
    page = (
      // The bar floats over the transcript (DESIGN.md → Phone → Chat); index.css pads the messages by its height.
      <main data-phone-thread="" className="relative flex h-full min-h-0 flex-col bg-background">
        {route.name === 'chat' && route.compose ? (
          <PhoneNewChatBar onClose={backToMobileList}>
            <OfflineBanner />
          </PhoneNewChatBar>
        ) : (
          <PhoneChatBar onBack={backToMobileList} onOpenTools={() => onPanelOpenChange(true)}>
            <OfflineBanner />
          </PhoneChatBar>
        )}
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          <ChatView />
        </div>
      </main>
    )
  }

  return (
    <div
      data-phone-page=""
      style={{ viewTransitionName: 'phone-page' }}
      className="fixed inset-0 flex flex-col overflow-hidden overscroll-none bg-shell"
    >
      <div
        ref={pageRef}
        tabIndex={-1}
        data-mobile-screen={screen}
        className="flex min-h-0 flex-1 flex-col outline-none"
      >
        {page}
      </div>
      {/* The chat's pull request is pushed over the chat, which stays mounted so its scroll and draft wait under it. */}
      {screen === 'thread' && route.name === 'chat' && route.pr && route.sessionId ? (
        <PhonePullRequestPage
          key={`${route.sessionId}:${route.prNumber ?? ''}`}
          sessionId={route.sessionId}
          number={route.prNumber ?? null}
          onBack={backFromPullRequest}
        />
      ) : null}
      <Drawer.Root open={toolsOpen} onOpenChange={onPanelOpenChange} swipeDirection="right">
        <Drawer.Portal>
          <Drawer.Backdrop className="fixed inset-0 z-40 bg-black opacity-[calc(0.25*(1-var(--drawer-swipe-progress)))] transition-opacity duration-[400ms] ease-(--ease-continuity) data-swiping:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength)*380ms)] motion-reduce:duration-150 motion-reduce:data-ending-style:duration-150" />
          <Drawer.Viewport className="fixed inset-0 z-40 flex items-stretch justify-end overflow-hidden">
            <Drawer.Popup className="-mr-12 flex h-full w-[calc(100vw+3rem)] flex-col bg-shell pt-[env(safe-area-inset-top,0px)] pr-[calc(3rem+env(safe-area-inset-right,0px))] pb-[env(safe-area-inset-bottom,0px)] pl-[env(safe-area-inset-left,0px)] outline-none [transform:translateX(var(--drawer-swipe-movement-x,0px))] transition-transform duration-[400ms] ease-(--ease-continuity) data-swiping:duration-0 data-swiping:select-none data-starting-style:[transform:translateX(calc(100%-3rem+2px))] data-ending-style:[transform:translateX(calc(100%-3rem+2px))] data-ending-style:duration-[calc(var(--drawer-swipe-strength)*380ms)] motion-reduce:[transform:none] motion-reduce:transition-opacity motion-reduce:duration-150 motion-reduce:data-starting-style:[transform:none] motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:[transform:none] motion-reduce:data-ending-style:opacity-0 motion-reduce:data-ending-style:duration-150">
              <Drawer.Title className="sr-only">Tools</Drawer.Title>
              <Drawer.Content className="flex min-h-0 flex-1 flex-col">
                <SidePanel className="h-full w-full" project={project} isDesktop={false} onCollapse={closePanel} />
              </Drawer.Content>
            </Drawer.Popup>
          </Drawer.Viewport>
        </Drawer.Portal>
      </Drawer.Root>
      <PhoneSettingsSheet />
      <Toast />
    </div>
  )
}

function MobilePage({ title, onBack, children }: { title: string; onBack: () => void; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex h-[calc(3rem+env(safe-area-inset-top,0px))] shrink-0 items-center gap-1 px-1.5 pt-[env(safe-area-inset-top,0px)]">
        <IconButton label="Back" data-touch-icon="" className="touch:size-11" onClick={onBack}>
          <ArrowLeft />
        </IconButton>
        <h1 className="min-w-0 truncate px-1 text-headline text-foreground">{title}</h1>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">{children}</div>
    </div>
  )
}
