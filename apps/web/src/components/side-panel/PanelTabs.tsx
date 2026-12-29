import { useEffect, useLayoutEffect, useRef, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { Maximize2, Minimize2, PanelRight, Plus, X } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { useSlidingIndicator } from '@/hooks/use-sliding-indicator'
import { cn } from '@/lib/utils'
import type { PanelTab, PanelTool } from '@/state/side-panel-store'
import { tabLabel, TOOLS } from './tools'

type PanelTabsProps = {
  tabs: PanelTab[]
  tools?: typeof TOOLS
  activeTabId: string | null
  onActivate: (tabId: string) => void
  onClose: (tabId: string) => void
  /** A tool picked from the + menu. */
  onOpenTool: (tool: PanelTool) => void
  /** Wide screens only: the panel can take the chat's room. */
  maximized?: boolean
  onToggleMaximize?: () => void
  /** Off on desktop unless maximized: the chat header's toggle closes the panel. */
  showClose?: boolean
  closeButtonRef?: RefObject<HTMLButtonElement | null>
  onCollapse: () => void
  /** Phone only: Back to the chat, ahead of the tabs. The row's icon controls grow to 44px with it. */
  leading?: ReactNode
}

/** The side panel's top row: its tabs, a + menu of tools to open, and maximize / close on the right. */
export function PanelTabs({
  tabs,
  tools = TOOLS,
  activeTabId,
  onActivate,
  onClose,
  onOpenTool,
  maximized,
  onToggleMaximize,
  showClose = true,
  closeButtonRef,
  onCollapse,
  leading,
}: PanelTabsProps) {
  const listRef = useRef<HTMLDivElement>(null)
  const tabPositions = useRef(new Map<string, number>())
  const tabKey = tabs.map((tab) => tab.id).join('|')
  const indicatorRef = useSlidingIndicator({
    containerRef: listRef,
    activeKey: activeTabId,
    layoutKey: tabs.map((tab) => tab.id).join('|'),
  })

  // Remaining tabs slide along the row when one is added or closed. Resize only updates the record.
  useLayoutEffect(() => {
    const list = listRef.current
    if (!list) return
    const nodes = [...list.querySelectorAll<HTMLElement>('[data-tab-id]')]
    const reduced = prefersReducedMotion()
    const seen = tabPositions.current.size > 0
    for (const node of nodes) {
      const id = node.dataset.tabId
      if (!id) continue
      const next = node.offsetLeft
      const prev = tabPositions.current.get(id)
      const shift = new DOMMatrix(getComputedStyle(node).transform).m41
      for (const animation of node.getAnimations()) animation.cancel()
      if (seen && prev !== undefined && !reduced) {
        const delta = prev + shift - next
        if (Math.abs(delta) >= 1) {
          const animation = node.animate([{ transform: `translateX(${delta}px)` }, { transform: 'translateX(0)' }], {
            duration: 200,
            easing: 'ease-in-out',
            fill: 'both',
          })
          animation.onfinish = () => animation.cancel()
        }
      } else if (seen && prev === undefined) {
        const animation = node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, fill: 'backwards' })
        animation.onfinish = () => animation.cancel()
      }
    }
    const nextPositions = new Map<string, number>()
    for (const node of nodes) {
      if (node.dataset.tabId) nextPositions.set(node.dataset.tabId, node.offsetLeft)
    }
    tabPositions.current = nextPositions
  }, [tabKey])

  useEffect(() => {
    const list = listRef.current
    if (!list) return
    const remember = () => {
      const nextPositions = new Map<string, number>()
      for (const node of list.querySelectorAll<HTMLElement>('[data-tab-id]')) {
        if (node.dataset.tabId) nextPositions.set(node.dataset.tabId, node.offsetLeft)
      }
      tabPositions.current = nextPositions
    }
    const observer = new ResizeObserver(remember)
    observer.observe(list)
    return () => observer.disconnect()
  }, [])

  // Keep the active tab in view when it changes (a new tab, or one opened from the tree). Only the strip scrolls:
  // `scrollIntoView` also moved the phone's panel while it was still sliding in, which hid its Back button.
  useEffect(() => {
    const list = listRef.current
    const active = list?.querySelector<HTMLElement>('[data-active="true"]')
    if (!list || !active) return
    const start = active.offsetLeft
    const end = start + active.offsetWidth
    if (start < list.scrollLeft) list.scrollLeft = start
    else if (end > list.scrollLeft + list.clientWidth) list.scrollLeft = end - list.clientWidth
  }, [activeTabId, tabs.length])

  return (
    <div className={cn('flex h-12 shrink-0 items-center gap-1 pr-3', leading ? 'pl-1.5' : 'pl-2')}>
      {leading}
      <div
        ref={listRef}
        role="tablist"
        aria-label="Side panel tabs"
        className="scrollbar-none relative flex min-w-0 items-center gap-1 overflow-x-auto"
      >
        <div
          ref={indicatorRef}
          aria-hidden
          className="pointer-events-none absolute top-0 left-0 z-0 rounded-(--radius-control) bg-surface-active opacity-0"
        />
        {tabs.map((tab) => {
          const { title, icon } = tabLabel(tab)
          const active = tab.id === activeTabId
          return (
            <div
              key={tab.id}
              data-tab-id={tab.id}
              data-active={active}
              className={cn(
                'group relative z-1 flex h-[30px] max-w-[200px] min-w-[72px] shrink items-center rounded-(--radius-control) text-sm transition-colors',
                active ? 'text-foreground' : 'text-muted-foreground hover:bg-surface-hover',
              )}
              onAuxClick={(event: MouseEvent) => {
                if (event.button === 1) {
                  event.preventDefault()
                  onClose(tab.id)
                }
              }}
            >
              <button
                type="button"
                role="tab"
                aria-selected={active}
                title={title}
                onClick={() => onActivate(tab.id)}
                className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-(--radius-control) pr-7 pl-3 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-[15px] [&_svg]:shrink-0"
              >
                {icon}
                <span className="min-w-0 truncate">{title}</span>
              </button>
              <button
                type="button"
                aria-label={`Close ${title}`}
                onClick={() => onClose(tab.id)}
                className="absolute right-[5px] flex size-5 items-center justify-center rounded-(--radius-control) text-muted-foreground opacity-0 transition-opacity group-has-[:focus-visible]:opacity-100 group-hover:opacity-100 group-data-[active=true]:opacity-100 hover:bg-surface-active hover:text-foreground focus-visible:opacity-100 [&_svg]:size-3"
              >
                <X />
              </button>
            </div>
          )
        })}
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <IconButton
              label="New tab"
              data-touch-icon={leading ? '' : undefined}
              className="shrink-0 aria-expanded:bg-surface-active aria-expanded:text-foreground"
            />
          }
        >
          <Plus />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          {tools.map((item) => (
            <DropdownMenuItem
              key={item.id}
              className="h-8 gap-2 [&_svg]:size-[15px] [&_svg]:text-foreground/70"
              onClick={() => onOpenTool(item.id)}
            >
              {item.icon}
              <span>{item.label}</span>
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
      <div className="ml-auto flex shrink-0 items-center gap-0.5">
        {onToggleMaximize ? (
          <IconButton label={maximized ? 'Restore panel' : 'Maximize panel'} onClick={onToggleMaximize}>
            {maximized ? <Minimize2 /> : <Maximize2 />}
          </IconButton>
        ) : null}
        {showClose ? (
          <IconButton ref={closeButtonRef} label="Close side panel" shortcut="⌘⌥B" onClick={onCollapse}>
            <PanelRight />
          </IconButton>
        ) : null}
      </div>
    </div>
  )
}
