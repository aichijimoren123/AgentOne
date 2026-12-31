import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type CSSProperties } from 'react'
import type { Layout, PanelImperativeHandle } from 'react-resizable-panels'
import { ChatHeader } from '@/components/chat/ChatHeader'
import { ChatView } from '@/components/chat/ChatView'
import { HostOfflineNotice } from '@/components/chat/HostOfflineNotice'
import { PluginsPage } from '@/components/plugins/PluginsPage'
import { SettingsDialog, SettingsPage } from '@/components/settings/SettingsPage'
import { CodeReviewView } from '@/components/review/CodeReviewView'
import { Sidebar } from '@/components/sidebar/Sidebar'
import { SidePanel } from '@/components/side-panel/SidePanel'
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from '@/components/ui/resizable'
import { readStored, writeStored } from '@/lib/storage'
import { cn } from '@/lib/utils'
import {
  MOBILE_STACK_STATE,
  backToMobileList,
  backToWorkspaces,
  chatRoutePath,
  closeSettings,
  navigate,
  newChatRoutePath,
  useHashRoute,
  type Route,
} from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useSessionRoute } from '@/hooks/use-session-route'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { useChat } from '@/state/chat-context'
import { useSidePanel } from '@/state/side-panel-store'
import { useTerminals } from '@/state/terminal-context'
import { Toast } from './Toast'
import { MobileShell } from './MobileShell'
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
 * Two columns, like Settings: chat history on the tray, and one white main vessel beside it. The vessel
 * holds the conversation (its header row included) and, behind a hairline, the optional tool panel.
 * Below 768px, `MobileShell` replaces both drawers with one full-screen page at a time.
 */
export function AppShell() {
  const route = useHashRoute()
  // Desktop Settings is a dialog over the page it was opened from; that page stays rendered behind it.
  const [behind, setBehind] = useState<Route>(() => (route.name === 'settings' ? { name: 'chat' } : route))
  if (route.name !== 'settings' && JSON.stringify(route) !== JSON.stringify(behind)) setBehind(route)
  const view = route.name === 'settings' ? behind : route
  const { startNewChat, projects, activeSession, newChatProject } = useChat()
  useSessionRoute()
  const { hub, current } = useTerminals()
  const hostOffline = hub && current !== null && !current.online
  const isDesktop = useMediaQuery('(min-width: 768px)')
  const [desktopSidebar, setDesktopSidebar] = useState(true)
  const [prevIsDesktop, setPrevIsDesktop] = useState(isDesktop)
  const [sidebarDuration, setSidebarDuration] = useState('0ms')
  const [searchOpen, setSearchOpen] = useState(false)
  const [desktopPanel, setDesktopPanel] = useState(() => readStored(SIDE_PANEL_KEY) === 'open')
  const [panelMounted, setPanelMounted] = useState(() => readStored(SIDE_PANEL_KEY) === 'open')
  const [panelAnimating, setPanelAnimating] = useState(false)
  const [panelDuration, setPanelDuration] = useState('0ms')
  const [frozenPanelWidth, setFrozenPanelWidth] = useState<number | null>(null)
  const [mobilePanel, setMobilePanel] = useState(false)
  const [maximized, setMaximized] = useState(false)
  const sidebarRef = useRef<HTMLElement | null>(null)
  const openSidebarRef = useRef<HTMLButtonElement | null>(null)
  const closeSidebarRef = useRef<HTMLButtonElement | null>(null)
  const sidebarFocusTargetRef = useRef<'open' | 'close' | null>(null)
  const panelElementRef = useRef<HTMLElement | null>(null)
  const openPanelRef = useRef<HTMLButtonElement | null>(null)
  const closePanelRef = useRef<HTMLButtonElement | null>(null)
  const panelFocusTargetRef = useRef<'open' | 'close' | null>(null)
  const sideRef = useRef<PanelImperativeHandle | null>(null)
  const panelTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const panelFrameRef = useRef<number | null>(null)
  const desktopPanelRef = useRef(desktopPanel)
  const maximizedRef = useRef(maximized)
  const panelWidth = useSidePanel((state) => state.width)
  const setPanelWidth = useSidePanel((state) => state.setWidth)
  const [groupElement, setGroupElement] = useState<HTMLDivElement | null>(null)
  const groupElementRef = useRef<HTMLDivElement | null>(null)
  const { panelMin, panelDefault, chatMin } = usePanelWidths(groupElement)
  const project =
    (activeSession ? projects.find((item) => item.id === activeSession.projectId) : null) ?? newChatProject

  // Responsive breakpoint changes are not user-initiated transitions (static exemption).
  if (prevIsDesktop !== isDesktop) {
    setPrevIsDesktop(isDesktop)
    setSidebarDuration('0ms')
    setPanelDuration('0ms')
    setPanelAnimating(false)
    setFrozenPanelWidth(null)
    setPanelMounted(desktopPanel)
  }

  const clearPanelTimers = useCallback(() => {
    if (panelTimerRef.current !== null) {
      clearTimeout(panelTimerRef.current)
      panelTimerRef.current = null
    }
    if (panelFrameRef.current !== null) {
      cancelAnimationFrame(panelFrameRef.current)
      panelFrameRef.current = null
    }
  }, [])

  useEffect(() => {
    desktopPanelRef.current = desktopPanel
  }, [desktopPanel])

  useEffect(() => {
    maximizedRef.current = maximized
  }, [maximized])

  useEffect(() => {
    groupElementRef.current = groupElement
  }, [groupElement])

  useEffect(() => clearPanelTimers, [clearPanelTimers])

  const panelMetricsRef = useRef({ panelMin, panelDefault, chatMin })
  useEffect(() => {
    panelMetricsRef.current = { panelMin, panelDefault, chatMin }
  }, [panelMin, panelDefault, chatMin])

  const computeTargetPanelWidth = useCallback(() => {
    const { panelMin: min, panelDefault: def, chatMin: cMin } = panelMetricsRef.current
    const wanted = useSidePanel.getState().width ?? def
    const groupW = groupElementRef.current?.getBoundingClientRect().width ?? 0
    if (!groupW) return Math.max(min, wanted)
    const room = Math.max(min, groupW - cMin - 1)
    return Math.round(Math.max(min, Math.min(wanted, room)))
  }, [])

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

  const setDesktopPanelOpen = useCallback(
    (next: boolean | ((open: boolean) => boolean), source: 'pointer' | 'keyboard') => {
      const current = desktopPanelRef.current
      const resolved = typeof next === 'function' ? next(current) : next
      if (resolved === current) return

      clearPanelTimers()
      const durationMs = source === 'keyboard' ? 220 : 260
      const reduced = prefersReducedMotion()
      setPanelDuration(`${durationMs}ms`)
      setMaximized(false)

      const active = document.activeElement
      if (!resolved && (source === 'pointer' || panelElementRef.current?.contains(active))) {
        panelFocusTargetRef.current = 'open'
      } else if (resolved && (source === 'pointer' || active === openPanelRef.current)) {
        panelFocusTargetRef.current = 'close'
      } else {
        panelFocusTargetRef.current = null
      }

      if (resolved) {
        const targetPx = computeTargetPanelWidth()
        setPanelMounted(true)
        setDesktopPanel(true)
        if (reduced) {
          setFrozenPanelWidth(null)
          setPanelAnimating(false)
          panelFrameRef.current = requestAnimationFrame(() => {
            panelFrameRef.current = null
            sideRef.current?.resize(targetPx)
          })
          return
        }
        setFrozenPanelWidth(targetPx)
        setPanelAnimating(true)
        panelFrameRef.current = requestAnimationFrame(() => {
          panelFrameRef.current = null
          // Commit the flex-grow transition class before changing the track size.
          void groupElementRef.current?.offsetWidth
          sideRef.current?.resize(targetPx)
        })
        panelTimerRef.current = setTimeout(() => {
          panelTimerRef.current = null
          setPanelAnimating(false)
          setFrozenPanelWidth(null)
        }, durationMs + 40)
      } else {
        const currentPx = Math.round(sideRef.current?.getSize().inPixels || computeTargetPanelWidth())
        setDesktopPanel(false)
        if (reduced) {
          setPanelAnimating(false)
          setFrozenPanelWidth(null)
          panelTimerRef.current = setTimeout(() => {
            panelTimerRef.current = null
            sideRef.current?.collapse()
            setPanelMounted(false)
          }, 150)
          return
        }
        setFrozenPanelWidth((prev) => prev ?? currentPx)
        setPanelAnimating(true)
        panelFrameRef.current = requestAnimationFrame(() => {
          panelFrameRef.current = null
          void groupElementRef.current?.offsetWidth
          sideRef.current?.collapse()
        })
        panelTimerRef.current = setTimeout(() => {
          panelTimerRef.current = null
          setPanelAnimating(false)
          setFrozenPanelWidth(null)
          setPanelMounted(false)
        }, durationMs + 40)
      }
    },
    [clearPanelTimers, computeTargetPanelWidth],
  )

  const collapsePanel = useCallback(() => setDesktopPanelOpen(false, 'pointer'), [setDesktopPanelOpen])

  const toggleMaximizePanel = useCallback(() => {
    if (!desktopPanelRef.current) return
    clearPanelTimers()
    const nextMax = !maximizedRef.current
    const reduced = prefersReducedMotion()
    setPanelDuration('260ms')
    setFrozenPanelWidth(null)
    setPanelAnimating(!reduced)
    setMaximized(nextMax)
    panelFrameRef.current = requestAnimationFrame(() => {
      panelFrameRef.current = null
      if (!reduced) void groupElementRef.current?.offsetWidth
      sideRef.current?.resize(nextMax ? '100%' : computeTargetPanelWidth())
    })
    if (!reduced) {
      panelTimerRef.current = setTimeout(() => {
        panelTimerRef.current = null
        setPanelAnimating(false)
      }, 300)
    }
  }, [clearPanelTimers, computeTargetPanelWidth])

  useEffect(() => {
    const target = panelFocusTargetRef.current
    if (!target || !isDesktop) return
    panelFocusTargetRef.current = null
    const frame = requestAnimationFrame(() => {
      if (target === 'open') openPanelRef.current?.focus()
      else closePanelRef.current?.focus()
    })
    return () => cancelAnimationFrame(frame)
  }, [desktopPanel, isDesktop])

  useEffect(() => {
    writeStored(SIDE_PANEL_KEY, desktopPanel ? 'open' : 'closed')
  }, [desktopPanel])

  // Anything in the chat can ask for the panel (a terminal opened from the composer, say).
  useEffect(() => {
    const open = () => (isDesktop ? setDesktopPanelOpen(true, 'pointer') : setMobilePanel(true))
    window.addEventListener('agent-desk:open-side-panel', open)
    return () => window.removeEventListener('agent-desk:open-side-panel', open)
  }, [isDesktop, setDesktopPanelOpen])

  // Remember the width the user dragged the panel to; window resizes and maximizing do not count.
  function onLayoutChanged(_layout: Layout, meta: { isUserInteraction: boolean }) {
    if (!meta.isUserInteraction) return
    const size = Math.round(sideRef.current?.getSize().inPixels ?? 0)
    if (size <= 1) {
      clearPanelTimers()
      setPanelAnimating(false)
      setFrozenPanelWidth(null)
      setDesktopPanel(false)
      setPanelMounted(false)
      setMaximized(false)
      return
    }
    if (!maximized) setPanelWidth(size)
  }

  const mobilePushed = route.name !== 'chat' || Boolean(route.sessionId) || Boolean(route.compose)
  const phoneProjectId = route.name === 'chat' ? route.projectId : undefined
  const phoneSessionId = route.name === 'chat' ? route.sessionId : undefined
  const phoneCompose = route.name === 'chat' ? route.compose : undefined

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey)) return
      const key = event.key.toLowerCase()

      // ⌘⌥B / Ctrl+Alt+B: toggle the right side panel (event.code, since ⌥ changes event.key on macOS)
      if (event.code === 'KeyB' && event.altKey && !event.shiftKey && route.name !== 'settings') {
        event.preventDefault()
        if (isDesktop) setDesktopPanelOpen((open) => !open, 'keyboard')
        else setMobilePanel((open) => !open)
        return
      }
      if (event.altKey) return

      // ⌘B / Ctrl+B: toggle the desktop sidebar. On a phone, return to the session list.
      if (key === 'b' && !event.shiftKey && route.name !== 'settings') {
        event.preventDefault()
        if (isDesktop) setDesktopSidebarOpen((open) => !open, 'keyboard')
        else if (phoneProjectId && !phoneSessionId && !phoneCompose) backToWorkspaces()
        else if (mobilePushed) backToMobileList()
        return
      }

      // ⌘K / Ctrl+K: open sidebar and focus chat search. On a phone, the list is the page that searches.
      if (key === 'k' && !event.shiftKey) {
        event.preventDefault()
        if (route.name === 'settings') closeSettings()
        if (isDesktop) setDesktopSidebarOpen(true, 'keyboard', { focusSearch: true })
        else if (mobilePushed) navigate(chatRoutePath())
        setSearchOpen(true)
        return
      }

      // ⌘⇧O / Ctrl+Shift+O: start a new chat
      if (key === 'o' && event.shiftKey) {
        event.preventDefault()
        startNewChat()
        if (isDesktop) {
          if (route.name !== 'chat') navigate(chatRoutePath())
        } else {
          navigate(newChatRoutePath(), { state: MOBILE_STACK_STATE })
        }
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    isDesktop,
    mobilePushed,
    phoneCompose,
    phoneProjectId,
    phoneSessionId,
    route.name,
    setDesktopPanelOpen,
    setDesktopSidebarOpen,
    startNewChat,
  ])

  if (route.name === 'settings' && !isDesktop) {
    return (
      <>
        <SettingsPage section={route.section} />
        <Toast />
      </>
    )
  }

  if (!isDesktop) {
    return (
      <MobileShell
        searchOpen={searchOpen}
        onSearchOpenChange={setSearchOpen}
        panelOpen={mobilePanel}
        onPanelOpenChange={setMobilePanel}
      />
    )
  }

  const chat = (
    <main className="flex h-full min-w-0 flex-1 flex-col">
      <ChatHeader
        sidebarOpen={desktopSidebar}
        sidebarDuration={sidebarDuration}
        openSidebarRef={openSidebarRef}
        onOpenSidebar={() => setDesktopSidebarOpen(true, 'pointer')}
        panelOpen={desktopPanel}
        hidePanelToggle={maximized}
        panelDuration={panelDuration}
        panelToggleRef={openPanelRef}
        onTogglePanel={() => setDesktopPanelOpen((open) => !open, 'pointer')}
      />
      {/* The header shares the main vessel's white. */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
        <OfflineBanner />
        {view.name === 'review' ? (
          hostOffline ? (
            <HostOfflineNotice />
          ) : (
            <CodeReviewView />
          )
        ) : view.name === 'plugins' ? (
          hostOffline ? (
            <HostOfflineNotice />
          ) : (
            <PluginsPage tab={view.tab} pluginName={view.pluginName} />
          )
        ) : (
          <ChatView />
        )}
      </div>
    </main>
  )

  return (
    <div className="flex h-dvh overflow-hidden bg-shell">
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
      {/* The main vessel: one white surface on the tray, 8px from the window's edges (and from the sidebar's
          side once it is collapsed). Opening the side panel only moves the hairline inside it; the vessel's
          own edges never move. */}
      <div
        style={{ '--sidebar-duration': sidebarDuration, viewTransitionName: 'vessel' } as CSSProperties}
        className={cn(
          'vessel-margins-desktop my-2 mr-2 min-w-0 flex-1 overflow-hidden rounded-(--radius-surface) border border-border bg-background',
          !desktopSidebar && 'ml-2',
        )}
      >
        <ResizablePanelGroup
          orientation="horizontal"
          data-panel-animating={panelAnimating ? 'true' : undefined}
          style={{ '--panel-duration': panelDuration } as CSSProperties}
          className="min-w-0"
          elementRef={setGroupElement}
          onLayoutChanged={onLayoutChanged}
        >
          <ResizablePanel id="chat" minSize={maximized ? 0 : chatMin} style={{ overflow: 'hidden' }}>
            {chat}
          </ResizablePanel>
          {/* The hairline between the conversation and the panel is the resize handle, with an 8px hit area.
              It darkens on hover and turns Signal Blue while dragging. */}
          <ResizableHandle
            disabled={!desktopPanel || maximized}
            className={cn(
              'z-10 transition-colors data-[separator=active]:bg-ring/60 data-[separator=hover]:bg-border-strong',
              desktopPanel && !maximized ? 'w-px after:w-2' : 'pointer-events-none w-0 bg-transparent after:w-0',
            )}
            onPointerDown={() => {
              if (!panelAnimating) return
              clearPanelTimers()
              setPanelAnimating(false)
              setFrozenPanelWidth(null)
            }}
            onDoubleClick={() => {
              if (!desktopPanel || maximized) return
              clearPanelTimers()
              const reduced = prefersReducedMotion()
              setPanelDuration('260ms')
              setFrozenPanelWidth(null)
              setPanelAnimating(!reduced)
              setPanelWidth(null)
              panelFrameRef.current = requestAnimationFrame(() => {
                panelFrameRef.current = null
                if (!reduced) void groupElementRef.current?.offsetWidth
                sideRef.current?.resize(panelDefault)
              })
              if (!reduced) {
                panelTimerRef.current = setTimeout(() => {
                  panelTimerRef.current = null
                  setPanelAnimating(false)
                }, 300)
              }
            }}
          />
          <ResizablePanel
            id="side"
            panelRef={sideRef}
            collapsible
            collapsedSize={0}
            defaultSize={desktopPanel ? (panelWidth ?? panelDefault) : 0}
            minSize={panelMin}
            groupResizeBehavior="preserve-pixel-size"
            style={{ overflow: 'hidden' }}
          >
            {panelMounted ? (
              <div
                aria-hidden={!desktopPanel || undefined}
                inert={!desktopPanel || undefined}
                data-closing={!desktopPanel ? 'true' : undefined}
                style={frozenPanelWidth !== null ? { width: frozenPanelWidth } : undefined}
                className="side-panel-reduced-fade h-full w-full"
              >
                <SidePanel
                  ref={panelElementRef}
                  closeButtonRef={closePanelRef}
                  project={project}
                  isDesktop
                  maximized={maximized}
                  onToggleMaximize={toggleMaximizePanel}
                  onCollapse={collapsePanel}
                />
              </div>
            ) : null}
          </ResizablePanel>
        </ResizablePanelGroup>
      </div>
      <SettingsDialog open={route.name === 'settings'} section={route.name === 'settings' ? route.section : null} />
      <Toast />
    </div>
  )
}
