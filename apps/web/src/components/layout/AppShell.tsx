import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import { Drawer } from '@base-ui/react/drawer'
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
import { cn } from '@/lib/utils'
import { navigate, useHashRoute } from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useChat } from '@/state/chat-context'
import { useSidePanel } from '@/state/side-panel-store'
import { Toast } from './Toast'
import { OfflineBanner } from '@/components/terminals/TerminalSwitcher'

const SIDE_PANEL_KEY = 'agent-desk.side-panel'
/** The chat column never gets narrower than this beside the side panel (unless the panel is maximized). */
const CHAT_MIN = 320
/** The narrowest the side panel can be dragged, when there is room for it beside the chat. */
const PANEL_MIN = 320
/** The panel's width when it opens, and what a double-click on the handle goes back to. */
const PANEL_DEFAULT = 760

function subscribeResize(onChange: () => void) {
  window.addEventListener('resize', onChange)
  return () => window.removeEventListener('resize', onChange)
}

/**
 * The pixel floors for the two columns sharing the width. The side panel opens at
 * `min(PANEL_DEFAULT, 50vw)` and can be dragged down to `PANEL_MIN` and up until the chat is at
 * `CHAT_MIN`. When the group is too narrow for both floors, the chat's gives way (down to nothing),
 * so the panel stays usable and its handle can still move.
 */
function usePanelWidths(group: HTMLElement | null) {
  const windowWidth = useSyncExternalStore(subscribeResize, () => window.innerWidth)
  const [groupWidth, setGroupWidth] = useState(0)
  useEffect(() => {
    if (!group) return
    const observer = new ResizeObserver(([entry]) => setGroupWidth(Math.round(entry!.contentRect.width)))
    observer.observe(group)
    return () => observer.disconnect()
  }, [group])
  const wanted = Math.max(PANEL_MIN, Math.min(PANEL_DEFAULT, Math.round(windowWidth / 2)))
  if (!groupWidth) return { panelMin: PANEL_MIN, panelDefault: wanted, chatMin: CHAT_MIN }
  const room = groupWidth - CHAT_MIN - 1
  if (room < PANEL_MIN) {
    const panelMin = Math.min(PANEL_MIN, groupWidth - 1)
    return { panelMin, panelDefault: panelMin, chatMin: 0 }
  }
  return { panelMin: PANEL_MIN, panelDefault: Math.min(wanted, room), chatMin: CHAT_MIN }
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
  const [prevIsDesktop, setPrevIsDesktop] = useState(isDesktop)
  const [sidebarDuration, setSidebarDuration] = useState('0ms')
  const [searchOpen, setSearchOpen] = useState(false)
  const [desktopPanel, setDesktopPanel] = useState(() => readStored(SIDE_PANEL_KEY) === 'open')
  const [mobilePanel, setMobilePanel] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const sidebarRef = useRef<HTMLElement | null>(null)
  const openSidebarRef = useRef<HTMLButtonElement | null>(null)
  const closeSidebarRef = useRef<HTMLButtonElement | null>(null)
  const sidebarFocusTargetRef = useRef<'open' | 'close' | null>(null)
  const sideRef = useRef<PanelImperativeHandle | null>(null)
  const panelWidth = useSidePanel((state) => state.width)
  const setPanelWidth = useSidePanel((state) => state.setWidth)
  const [groupElement, setGroupElement] = useState<HTMLDivElement | null>(null)
  const { panelMin, panelDefault, chatMin } = usePanelWidths(groupElement)
  const project =
    (activeSession ? projects.find((item) => item.id === activeSession.projectId) : null) ?? newChatProject

  // Responsive breakpoint changes are not user-initiated transitions (static exemption).
  if (prevIsDesktop !== isDesktop) {
    setPrevIsDesktop(isDesktop)
    setSidebarDuration('0ms')
  }

  const setDesktopSidebarOpen = useCallback(
    (
      next: boolean | ((open: boolean) => boolean),
      source: 'pointer' | 'keyboard',
      options?: { focusSearch?: boolean },
    ) => {
      setSidebarDuration(source === 'keyboard' ? '200ms' : '260ms')
      setDesktopSidebar((current) => {
        const resolved = typeof next === 'function' ? next(current) : next
        if (resolved === current) return current
        const active = document.activeElement
        if (!resolved && (source === 'pointer' || sidebarRef.current?.contains(active))) {
          sidebarFocusTargetRef.current = 'open'
        } else if (resolved && !options?.focusSearch && (source === 'pointer' || active === openSidebarRef.current)) {
          sidebarFocusTargetRef.current = 'close'
        } else {
          sidebarFocusTargetRef.current = null
        }
        return resolved
      })
    },
    [],
  )

  useEffect(() => {
    const target = sidebarFocusTargetRef.current
    if (!target || !isDesktop) return
    sidebarFocusTargetRef.current = null
    const frame = requestAnimationFrame(() => {
      if (target === 'open') openSidebarRef.current?.focus()
      else closeSidebarRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [desktopSidebar, isDesktop])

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
  const panelDefaultRef = useRef(panelDefault)
  useEffect(() => {
    panelDefaultRef.current = panelDefault
  }, [panelDefault])
  useEffect(() => {
    // A frame later, once the group has the chat's new minimum.
    const frame = requestAnimationFrame(() => {
      sideRef.current?.resize(maximized ? '100%' : (useSidePanel.getState().width ?? panelDefaultRef.current))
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
        if (isDesktop) setDesktopSidebarOpen((open) => !open, 'keyboard')
        else setMobileSidebar((open) => !open)
        return
      }

      // ⌘K / Ctrl+K: open sidebar and focus chat search
      if (key === 'k' && !event.shiftKey) {
        event.preventDefault()
        if (route.name === 'settings') navigate('')
        if (isDesktop) setDesktopSidebarOpen(true, 'keyboard', { focusSearch: true })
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
  }, [isDesktop, route.name, setDesktopSidebarOpen, startNewChat])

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
        sidebarOpen={isDesktop ? desktopSidebar : false}
        sidebarDuration={isDesktop ? sidebarDuration : '0ms'}
        openSidebarRef={openSidebarRef}
        onOpenSidebar={() => (isDesktop ? setDesktopSidebarOpen(true, 'pointer') : setMobileSidebar(true))}
        panelOpen={panelOpen}
        onOpenPanel={() => setPanelOpen(true)}
      />
      {/* The conversation vessel: white, resting on the tray. Its right edge gives way to the gutter when the
          side panel is open; on phones it is full-bleed. */}
      <div
        style={{ '--sidebar-duration': sidebarDuration } as CSSProperties}
        className={cn(
          'flex min-h-0 flex-1 flex-col overflow-hidden bg-background md:mb-2 md:rounded-(--radius-surface) md:border md:border-border md:transition-[margin-left] md:duration-(--sidebar-duration) md:ease-(--ease-continuity) motion-reduce:md:transition-none',
          desktopPanel ? 'md:mr-0' : 'md:mr-2',
          !desktopSidebar && 'md:ml-2',
        )}
      >
        <OfflineBanner />
        {route.name === 'review' ? (
          <CodeReviewView />
        ) : route.name === 'plugins' ? (
          <PluginsPage tab={route.tab} />
        ) : (
          <ChatView />
        )}
      </div>
    </main>
  )

  return (
    <div className="flex h-dvh overflow-hidden bg-shell">
      {isDesktop ? (
        <Sidebar
          ref={sidebarRef}
          closeButtonRef={closeSidebarRef}
          ariaHidden={!desktopSidebar}
          inert={!desktopSidebar}
          style={{ '--sidebar-duration': sidebarDuration } as CSSProperties}
          className={cn('sidebar-push-desktop', !desktopSidebar && 'sidebar-push-desktop-closed')}
          searchOpen={searchOpen}
          onSearchOpenChange={setSearchOpen}
          onCollapse={() => setDesktopSidebarOpen(false, 'pointer')}
          onNavigate={() => {}}
        />
      ) : (
        <Drawer.Root open={mobileSidebar} onOpenChange={setMobileSidebar} swipeDirection="left">
          <Drawer.Portal>
            <Drawer.Backdrop className="fixed inset-0 z-40 bg-black opacity-[calc(0.2*(1-var(--drawer-swipe-progress)))] transition-opacity duration-[380ms] ease-(--ease-continuity) data-swiping:duration-0 data-starting-style:opacity-0 data-ending-style:opacity-0 data-ending-style:duration-[calc(var(--drawer-swipe-strength)*380ms)] motion-reduce:duration-150 motion-reduce:data-ending-style:duration-150" />
            <Drawer.Viewport className="fixed inset-0 z-40 flex items-stretch justify-start">
              {/* Bleed 3rem past the left edge so a rightward rubber-band pull never exposes a gap. */}
              <Drawer.Popup className="-ml-12 flex h-full max-w-[calc(85vw+3rem)] touch-pan-y bg-sidebar pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)] pl-[calc(3rem+env(safe-area-inset-left,0px))] shadow-xl outline-none [transform:translateX(var(--drawer-swipe-movement-x))] transition-transform duration-[380ms] ease-(--ease-continuity) data-swiping:duration-0 data-swiping:select-none data-starting-style:[transform:translateX(calc(-100%+3rem-2px))] data-ending-style:[transform:translateX(calc(-100%+3rem-2px))] data-ending-style:duration-[calc(var(--drawer-swipe-strength)*380ms)] motion-reduce:[transform:none] motion-reduce:transition-opacity motion-reduce:duration-150 motion-reduce:data-starting-style:[transform:none] motion-reduce:data-starting-style:opacity-0 motion-reduce:data-ending-style:[transform:none] motion-reduce:data-ending-style:opacity-0 motion-reduce:data-ending-style:duration-150">
                <Sidebar
                  className="h-full max-w-[85vw]"
                  searchOpen={searchOpen}
                  onSearchOpenChange={setSearchOpen}
                  onCollapse={() => setMobileSidebar(false)}
                  onNavigate={() => setMobileSidebar(false)}
                />
              </Drawer.Popup>
            </Drawer.Viewport>
          </Drawer.Portal>
        </Drawer.Root>
      )}
      {isDesktop ? (
        <ResizablePanelGroup
          orientation="horizontal"
          className="min-w-0 flex-1"
          elementRef={setGroupElement}
          onLayoutChanged={onLayoutChanged}
        >
          <ResizablePanel id="chat" minSize={maximized ? 0 : chatMin} style={{ overflow: 'hidden' }}>
            {chat}
          </ResizablePanel>
          {desktopPanel ? (
            <>
              {/* An 8px tray gutter between the two vessels is the resize handle; a hairline shows in it on
                  hover and while dragging. */}
              <ResizableHandle
                disabled={maximized}
                className="w-2 bg-transparent after:w-2 before:absolute before:top-12 before:bottom-2 before:left-1/2 before:w-px before:-translate-x-1/2 before:rounded-full before:transition-colors data-[separator=active]:before:bg-ring/60 data-[separator=hover]:before:bg-border-strong"
                onDoubleClick={() => {
                  sideRef.current?.resize(panelDefault)
                  setPanelWidth(null)
                }}
              />
              <ResizablePanel
                id="side"
                panelRef={sideRef}
                defaultSize={panelWidth ?? panelDefault}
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
