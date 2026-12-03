import { useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { Layout, PanelImperativeHandle } from 'react-resizable-panels'
import { ChatHeader } from '@/components/chat/ChatHeader'
import { ChatView } from '@/components/chat/ChatView'
import { PluginsPage } from '@/components/plugins/PluginsPage'
import { SettingsPage } from '@/components/settings/SettingsPage'
import { CodeReviewView } from '@/components/review/CodeReviewView'
import { Sidebar } from '@/components/sidebar/Sidebar'
import { SidePanel } from '@/components/side-panel/SidePanel'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { readStored, writeStored } from '@/lib/storage'
import { navigate, useHashRoute } from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useChat } from '@/state/chat-context'
import { useSidePanel } from '@/state/side-panel-store'
import { Toast } from './Toast'
import { OfflineBanner } from '@/components/terminals/TerminalSwitcher'

const SIDE_PANEL_KEY = 'agent-desk.side-panel'
/** The chat column never gets narrower than this beside the side panel (unless the panel is maximized). */
const CHAT_MIN = 360
const PANEL_MAX_DEFAULT = 760

function subscribeResize(onChange: () => void) {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

/**
 * The side panel's narrowest (and default) width: `min(760px, 50vw)`, but never so wide that the
 * chat beside it drops under its own minimum in the room the two share.
 */
function usePanelMinWidth(group: HTMLElement | null) {
  const windowWidth = useSyncExternalStore(subscribeResize, () => window.innerWidth)
  const [groupWidth, setGroupWidth] = useState(0)
  useEffect(() => {
    if (!group) return
    const observer = new ResizeObserver(([entry]) => setGroupWidth(Math.round(entry!.contentRect.width)))
    observer.observe(group)
    return () => observer.disconnect()
  }, [group])
  const wanted = Math.min(PANEL_MAX_DEFAULT, Math.round(windowWidth / 2))
  return groupWidth ? Math.max(280, Math.min(wanted, groupWidth - CHAT_MIN - 1)) : wanted
}

/**
 * Chat history on the left, the conversation in the middle, and an optional tool panel on the right.
 * On narrow screens both side columns become drawers over the chat.
 */
export function AppShell() {
  const route = useHashRoute()
  const { startNewChat, projects, activeSession, newChatProject } = useChat()
  const isDesktop = useMediaQuery('(min-width: 768px)')
  const [desktopSidebar, setDesktopSidebar] = useState(true)
  const [mobileSidebar, setMobileSidebar] = useState(false)
  const [searchOpen, setSearchOpen] = useState(false)
  const [desktopPanel, setDesktopPanel] = useState(() => readStored(SIDE_PANEL_KEY) === 'open')
  const [mobilePanel, setMobilePanel] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const sideRef = useRef<PanelImperativeHandle | null>(null)
  const panelWidth = useSidePanel((state) => state.width)
  const setPanelWidth = useSidePanel((state) => state.setWidth)
  const [groupElement, setGroupElement] = useState<HTMLDivElement | null>(null)
  const panelMin = usePanelMinWidth(groupElement)
  const project =
    (activeSession ? projects.find((item) => item.id === activeSession.projectId) : null) ?? newChatProject

  const sidebarOpen = isDesktop ? desktopSidebar : mobileSidebar
  const setSidebarOpen = isDesktop ? setDesktopSidebar : setMobileSidebar
  const panelOpen = isDesktop ? desktopPanel : mobilePanel
  const setPanelOpen = isDesktop ? setDesktopPanel : setMobilePanel

  useEffect(() => {
    writeStored(SIDE_PANEL_KEY, desktopPanel ? 'open' : 'closed')
  }, [desktopPanel])

  // Anything in the chat can ask for the panel (a terminal opened from the composer, say).
  useEffect(() => {
    const open = () => (isDesktop ? setDesktopPanel(true) : setMobilePanel(true))
    window.addEventListener('agent-desk:open-side-panel', open)
    return () => window.removeEventListener('agent-desk:open-side-panel', open)
  }, [isDesktop])

  // Maximizing lets the chat shrink to nothing and gives the panel the whole width; restoring goes
  // back to the remembered width. Runs after render so the chat's minimum has changed first.
  const panelMinRef = useRef(panelMin)
  useEffect(() => {
    panelMinRef.current = panelMin
  }, [panelMin])
  useEffect(() => {
    // A frame later, once the group has the chat's new minimum.
    const frame = requestAnimationFrame(() => {
      sideRef.current?.resize(maximized ? '100%' : (useSidePanel.getState().width ?? panelMinRef.current))
    })
    return () => cancelAnimationFrame(frame)
  }, [maximized])

  function setDesktopPanelOpen(open: boolean | ((open: boolean) => boolean)) {
    setDesktopPanel(open)
    setMaximized(false)
  }

  // Remember the width the user dragged the panel to; window resizes and maximizing do not count.
  function onLayoutChanged(_layout: Layout, meta: { isUserInteraction: boolean }) {
    if (!meta.isUserInteraction || maximized) return
    const size = sideRef.current?.getSize().inPixels
    if (size) setPanelWidth(Math.round(size))
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey)) return
      const key = event.key.toLowerCase()

      // ⌘⌥B / Ctrl+Alt+B: toggle the right side panel (event.code, since ⌥ changes event.key on macOS)
      if (event.code === 'KeyB' && event.altKey && !event.shiftKey && route.name !== 'settings') {
        event.preventDefault()
        if (isDesktop) setDesktopPanelOpen((open) => !open)
        else setMobilePanel((open) => !open)
        return
      }
      if (event.altKey) return

      // ⌘B / Ctrl+B: toggle sidebar
      if (key === 'b' && !event.shiftKey && route.name !== 'settings') {
        event.preventDefault()
        if (isDesktop) setDesktopSidebar((open) => !open)
        else setMobileSidebar((open) => !open)
        return
      }

      // ⌘K / Ctrl+K: open sidebar and focus chat search
      if (key === 'k' && !event.shiftKey) {
        event.preventDefault()
        if (route.name === 'settings') navigate('')
        if (isDesktop) setDesktopSidebar(true)
        else setMobileSidebar(true)
        setSearchOpen(true)
        return
      }

      // ⌘⇧O / Ctrl+Shift+O: start a new chat
      if (key === 'o' && event.shiftKey) {
        event.preventDefault()
        if (route.name !== 'chat') navigate('')
        startNewChat()
        setMobileSidebar(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [isDesktop, route.name, startNewChat])

  if (route.name === 'settings') {
    return (
      <>
        <SettingsPage section={route.section} />
        <Toast />
      </>
    )
  }

  const chat = (
    <main className="flex h-full min-w-0 flex-1 flex-col">
      <ChatHeader
        sidebarOpen={sidebarOpen}
        onOpenSidebar={() => setSidebarOpen(true)}
        panelOpen={panelOpen}
        onOpenPanel={() => setPanelOpen(true)}
      />
      <OfflineBanner />
      {route.name === 'review' ? (
        <CodeReviewView />
      ) : route.name === 'plugins' ? (
        <PluginsPage tab={route.tab} />
      ) : (
        <ChatView />
      )}
    </main>
  )

  return (
    <div className="flex h-dvh overflow-hidden">
      {sidebarOpen && !isDesktop ? (
        <div aria-hidden="true" className="fixed inset-0 z-30 bg-black/20" onClick={() => setMobileSidebar(false)} />
      ) : null}
      {sidebarOpen ? (
        <Sidebar
          className={isDesktop ? undefined : 'fixed inset-y-0 left-0 z-40 shadow-xl'}
          searchOpen={searchOpen}
          onSearchOpenChange={setSearchOpen}
          onCollapse={() => setSidebarOpen(false)}
          onNavigate={() => setMobileSidebar(false)}
        />
      ) : null}
      {isDesktop ? (
        <ResizablePanelGroup
          orientation="horizontal"
          className="min-w-0 flex-1"
          elementRef={setGroupElement}
          onLayoutChanged={onLayoutChanged}
        >
          <ResizablePanel id="chat" minSize={maximized ? 0 : CHAT_MIN} style={{ overflow: 'hidden' }}>
            {chat}
          </ResizablePanel>
          {desktopPanel ? (
            <>
              <ResizableHandle
                disabled={maximized}
                className="bg-border transition-colors after:w-2 data-[separator=active]:bg-ring/50 data-[separator=hover]:bg-border-strong"
                onDoubleClick={() => {
                  sideRef.current?.resize(panelMin)
                  setPanelWidth(null)
                }}
              />
              <ResizablePanel
                id="side"
                panelRef={sideRef}
                defaultSize={panelWidth ?? panelMin}
                minSize={panelMin}
                groupResizeBehavior="preserve-pixel-size"
                style={{ overflow: 'hidden' }}
              >
                <SidePanel
                  project={project}
                  isDesktop
                  maximized={maximized}
                  onToggleMaximize={() => setMaximized((value) => !value)}
                  onCollapse={() => setDesktopPanelOpen(false)}
                />
              </ResizablePanel>
            </>
          ) : null}
        </ResizablePanelGroup>
      ) : (
        <>
          {chat}
          {mobilePanel ? (
            <>
              <div
                aria-hidden="true"
                className="fixed inset-0 z-30 bg-black/20"
                onClick={() => setMobilePanel(false)}
              />
              <SidePanel
                className="fixed inset-y-0 right-0 z-40 w-[min(560px,92vw)] shadow-xl"
                project={project}
                isDesktop={false}
                onCollapse={() => setMobilePanel(false)}
              />
            </>
          ) : null}
        </>
      )}
      <Toast />
    </div>
  )
}
