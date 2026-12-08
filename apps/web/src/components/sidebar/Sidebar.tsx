import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
  type PointerEvent,
  type Ref,
  type RefObject,
} from 'react'
import { Blocks, GitPullRequestArrow, Plus, SquarePen } from 'lucide-react'
import { currentTerminal } from '@/api/endpoints'
import { ScrollArea } from '@/components/ui/scroll-area'
import { cn } from '@/lib/utils'
import {
  MOBILE_STACK_STATE,
  chatRoutePath,
  navigate,
  newChatRoutePath,
  sessionRoutePath,
  useHashRoute,
} from '@/hooks/use-hash-route'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { useChat } from '@/state/chat-context'
import { useTerminals } from '@/state/terminal-context'
import { TerminalSwitcher } from '@/components/terminals/TerminalSwitcher'
import { SessionList } from './SessionList'
import { SessionListHeader } from './SessionListHeader'
import { SessionSearch } from './SessionSearch'
import { SidebarHeader } from './SidebarHeader'
import { SidebarNavItem } from './SidebarNavItem'
import { UserMenu } from './UserMenu'

type SidebarProps = {
  ref?: Ref<HTMLElement>
  style?: CSSProperties
  className?: string
  inert?: boolean
  ariaHidden?: boolean
  closeButtonRef?: RefObject<HTMLButtonElement | null>
  searchOpen?: boolean
  onSearchOpenChange?: (open: boolean) => void
  onCollapse: () => void
  /** Called after the user picks a chat, so a mobile drawer can close. Unused on the stack page. */
  onNavigate: () => void
  /** Full-screen session list: opening a chat pushes a history entry instead of swapping in place. */
  stack?: boolean
}

export function Sidebar({
  ref,
  style,
  className,
  inert,
  ariaHidden,
  closeButtonRef,
  searchOpen: controlledSearchOpen,
  onSearchOpenChange,
  onCollapse,
  onNavigate,
  stack = false,
}: SidebarProps) {
  const { activeSessionId, startNewChat, openSession } = useChat()
  const { hub, current } = useTerminals()
  const route = useHashRoute()
  const onChat = route.name === 'chat'
  const terminalId = route.name === 'chat' ? (route.hostId ?? currentTerminal()) : currentTerminal()
  const [internalSearchOpen, setInternalSearchOpen] = useState(false)
  const [query, setQuery] = useState('')

  const searchOpen = controlledSearchOpen ?? internalSearchOpen
  const setSearchOpen = (next: boolean) => {
    setInternalSearchOpen(next)
    onSearchOpenChange?.(next)
  }
  const searchButtonRef = useRef<HTMLButtonElement>(null)
  const searchRef = useRef<HTMLDivElement>(null)
  const shiftRef = useRef<HTMLDivElement>(null)
  const shiftAnim = useRef<Animation | null>(null)
  const shiftState = useRef<{ open: boolean; top: number } | null>(null)

  function closeSearch() {
    setSearchOpen(false)
    setQuery('')
    searchButtonRef.current?.focus()
  }

  useLayoutEffect(() => {
    const block = shiftRef.current
    if (!block) return

    let visualTop: number | null = null
    if (shiftAnim.current?.playState === 'running') {
      visualTop = block.getBoundingClientRect().top
      shiftAnim.current.cancel()
      shiftAnim.current = null
    }
    const layoutTop = block.getBoundingClientRect().top
    const prev = shiftState.current
    shiftState.current = { open: searchOpen, top: layoutTop }
    if (!prev || prev.open === searchOpen) return

    const fromTop = visualTop ?? prev.top
    const delta = fromTop - layoutTop
    const reduced = prefersReducedMotion()
    if (!reduced && Math.abs(delta) >= 1) {
      const animation = block.animate([{ transform: `translateY(${delta}px)` }, { transform: 'translateY(0)' }], {
        duration: window.matchMedia('(max-width: 767px)').matches ? 320 : 220,
        easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
        fill: 'both',
      })
      shiftAnim.current = animation
      animation.onfinish = () => {
        animation.cancel()
        if (shiftAnim.current === animation) shiftAnim.current = null
      }
    }
    if (searchOpen && searchRef.current) {
      const fade = searchRef.current.animate([{ opacity: 0 }, { opacity: 1 }], {
        duration: reduced ? 150 : 160,
        easing: reduced ? 'ease' : 'cubic-bezier(0.32, 0.72, 0, 1)',
        fill: 'backwards',
      })
      fade.onfinish = () => fade.cancel()
    }
  }, [searchOpen])

  function openNewChat(projectId?: string) {
    if (stack) {
      startNewChat(projectId)
      navigate(newChatRoutePath(terminalId), { state: MOBILE_STACK_STATE })
    } else {
      navigate(chatRoutePath())
      startNewChat(projectId)
    }
    onNavigate()
  }

  useEffect(() => {
    const block = shiftRef.current
    if (!block) return
    const remember = () => {
      if (!shiftRef.current || !shiftState.current) return
      if (shiftAnim.current?.playState === 'running') return
      shiftState.current.top = shiftRef.current.getBoundingClientRect().top
    }
    const onResize = () => {
      if (shiftAnim.current?.playState === 'running') {
        shiftAnim.current.cancel()
        shiftAnim.current = null
      }
      remember()
    }
    const observer = new ResizeObserver(remember)
    observer.observe(block)
    window.addEventListener('resize', onResize)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', onResize)
    }
  }, [])

  return (
    <aside
      ref={ref}
      style={{ ...style, viewTransitionName: stack ? undefined : 'sidebar' }}
      aria-label="Chats"
      aria-hidden={ariaHidden || undefined}
      inert={inert || undefined}
      className={cn(
        'flex shrink-0 flex-col bg-sidebar text-sidebar-foreground',
        stack ? 'h-full w-full pt-[env(safe-area-inset-top,0px)] pb-[env(safe-area-inset-bottom,0px)]' : 'w-[272px]',
        className,
      )}
    >
      <SidebarHeader
        searchOpen={searchOpen}
        closeButtonRef={closeButtonRef}
        showCollapse={!stack}
        onCollapse={onCollapse}
        searchButtonRef={searchButtonRef}
        onToggleSearch={() => (searchOpen ? closeSearch() : setSearchOpen(true))}
        trailing={stack ? <UserMenu compact /> : undefined}
      />

      {stack && hub && current ? (
        <section aria-labelledby="sidebar-host-heading">
          <h2
            id="sidebar-host-heading"
            className="pt-1 pr-4 pb-1.5 pl-4.5 text-[13px] font-medium text-muted-foreground"
          >
            Host
          </h2>
          <TerminalSwitcher list />
        </section>
      ) : (
        <TerminalSwitcher />
      )}

      <nav aria-label="Primary" className={cn('flex flex-col gap-1 px-2', stack && 'pt-3')}>
        {stack ? null : (
          <SidebarNavItem
            icon={<SquarePen />}
            label="New Chat"
            shortcut="⌘⇧O"
            vessel
            active={onChat && activeSessionId === null}
            onClick={() => openNewChat()}
          />
        )}
        <SidebarNavItem
          icon={<GitPullRequestArrow />}
          label="Code review"
          active={route.name === 'review'}
          onClick={() => {
            navigate('/review', stack ? { state: MOBILE_STACK_STATE } : undefined)
            onNavigate()
          }}
        />
        <SidebarNavItem
          icon={<Blocks />}
          label="Plugins"
          active={route.name === 'plugins'}
          onClick={() => {
            navigate('/plugins', stack ? { state: MOBILE_STACK_STATE } : undefined)
            onNavigate()
          }}
        />
      </nav>

      {searchOpen ? <SessionSearch ref={searchRef} value={query} onChange={setQuery} onClose={closeSearch} /> : null}

      {/* The list slides down when search opens, instead of the column jumping. */}
      <div ref={shiftRef} className="flex min-h-0 flex-1 flex-col">
        <SessionListHeader stack={stack} />

        {/* An overlay scrollbar, so the rows keep the same 8px right edge as the nav above instead of
            giving up a native scrollbar's width. Quiet like the app's native bars: shown on hover or while scrolling. */}
        <ScrollArea
          className="min-h-0 flex-1"
          scrollbarClassName="w-2 p-0.5 opacity-0 transition-opacity data-vertical:w-2 data-hovering:opacity-100 data-scrolling:opacity-100 pointer-coarse:opacity-100 [&>[data-slot=scroll-area-thumb]]:bg-foreground/16 [&>[data-slot=scroll-area-thumb]:hover]:bg-foreground/28"
        >
          <div className={stack ? 'px-2 pb-4' : 'px-2 pb-3'}>
            <SessionList
              query={query}
              showActive={onChat}
              stack={stack}
              onSelect={(id) => {
                if (stack) navigate(sessionRoutePath(id, terminalId), { state: MOBILE_STACK_STATE })
                else navigate(chatRoutePath())
                openSession(id)
                onNavigate()
              }}
              onNewChat={(projectId) => openNewChat(projectId)}
            />
          </div>
        </ScrollArea>
      </div>

      {stack ? <MobileNewChatBar onStart={() => openNewChat()} /> : <UserMenu />}
    </aside>
  )
}

/**
 * Persistent new-chat field on the phone session list. A tap starts the chat without focusing
 * the field, so the soft keyboard does not flash open and shut. Keyboard focus and submit
 * start the same chat.
 */
function MobileNewChatBar({ onStart }: { onStart: () => void }) {
  function startFromPointer(event: PointerEvent<HTMLFormElement>) {
    event.preventDefault()
    onStart()
  }

  function startFromSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    onStart()
  }

  return (
    <form
      data-new-chat-bar=""
      className="shrink-0 px-3 pt-1 pb-3"
      onPointerDown={startFromPointer}
      onSubmit={startFromSubmit}
    >
      <div className="rounded-(--radius-composer) bg-shell p-1 shadow-(--shadow-composer) ring-1 ring-ink/8">
        <label className="flex min-h-11 items-center gap-1 rounded-[calc(var(--radius-composer)-4px)] bg-card px-1.5 shadow-(--shadow-card) ring-1 ring-ink/7">
          <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center text-muted-foreground">
            <Plus className="size-4" />
          </span>
          <input
            type="text"
            name="new-chat"
            aria-label="New chat"
            placeholder="Ask, plan, or build something"
            enterKeyHint="go"
            autoComplete="off"
            className="h-11 min-w-0 flex-1 bg-transparent text-[15px] outline-none placeholder:text-muted-foreground/80"
            onFocus={onStart}
          />
        </label>
      </div>
    </form>
  )
}
