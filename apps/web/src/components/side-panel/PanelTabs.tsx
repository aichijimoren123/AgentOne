import { useEffect, useRef, type MouseEvent, type RefObject } from 'react'
import { Maximize2, Minimize2, PanelRight, Plus, X } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useSlidingIndicator } from '@/hooks/use-sliding-indicator'
import { cn } from '@/lib/utils'
import type { PanelTab, PanelTool } from '@/state/side-panel-store'
import { tabLabel, TOOLS } from './tools'

type PanelTabsProps = {
  tabs: PanelTab[]
  activeTabId: string | null
  onActivate: (tabId: string) => void
  onClose: (tabId: string) => void
  /** A tool picked from the + menu. */
  onOpenTool: (tool: PanelTool) => void
  /** Wide screens only: the panel can take the chat's room. */
  maximized?: boolean
  onToggleMaximize?: () => void
  closeButtonRef?: RefObject<HTMLButtonElement | null>
  onCollapse: () => void
}

/** The side panel's top row: its tabs, a + menu of tools to open, and maximize / close on the right. */
export function PanelTabs({
  tabs,
  activeTabId,
  onActivate,
  onClose,
  onOpenTool,
  maximized,
  onToggleMaximize,
  closeButtonRef,
  onCollapse,
}: PanelTabsProps) {
  const listRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useSlidingIndicator({
    containerRef: listRef,
    activeKey: activeTabId,
    layoutKey: tabs.map((tab) => tab.id).join('|'),
  })

  // Keep the active tab in view when it changes (a new tab, or one opened from the tree).
  useEffect(() => {
    const active = listRef.current?.querySelector<HTMLElement>('[data-active="true"]')
    active?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  }, [activeTabId, tabs.length])

  return (
    <div className="flex h-12 shrink-0 items-center gap-1 pr-3 pl-2">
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
              className="shrink-0 aria-expanded:bg-surface-active aria-expanded:text-foreground"
            />
          }
        >
          <Plus />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48">
          {TOOLS.map((item) => (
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
        <IconButton ref={closeButtonRef} label="Close side panel" shortcut="⌘⌥B" onClick={onCollapse}>
          <PanelRight />
        </IconButton>
      </div>
    </div>
  )
}
