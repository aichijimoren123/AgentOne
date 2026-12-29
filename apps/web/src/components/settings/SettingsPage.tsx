import { useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { Dialog as DialogPrimitive } from '@base-ui/react/dialog'
import { Search, XIcon, type LucideIcon } from 'lucide-react'
import { HostOfflineNotice } from '@/components/chat/HostOfflineNotice'
import { UserMenu } from '@/components/sidebar/UserMenu'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { closeSettings, navigate } from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useSlidingIndicator } from '@/hooks/use-sliding-indicator'
import { cn } from '@/lib/utils'
import { PhoneSettingsRoute } from './PhoneSettings'
import { matchesQuery, normalizedSection, sectionSubpath, useSettingsSections } from './settings-sections'

/**
 * A settings route (`#/settings/<id>`). Phones open Settings as a sheet over the page (PhoneSettings); wider
 * screens show it as a dialog over the page that stays behind it (`SettingsDialog`).
 */
export function SettingsPage({ section }: { section: string | null }) {
  const isPhone = useMediaQuery('(max-width: 767px)')
  return isPhone ? <PhoneSettingsRoute section={section} /> : <SettingsDialog open section={section} />
}

/**
 * Settings on desktop (DESIGN.md → Settings): a large dialog over the page you were on, the way the phone's
 * sheet is. Settings are a quick task you come back from, so the chat stays in sight, dimmed, and ✕, Escape, a
 * click outside, or Back return to it as it was. Inside: search and the sections on the left, the section on
 * the right. Choosing a section replaces the URL, so Back closes the dialog instead of walking the sections.
 */
export function SettingsDialog({ open, section }: { open: boolean; section: string | null }) {
  // While it fades out the route is already the page behind; keep showing the section it closed on.
  const [shown, setShown] = useState(section)
  if (open && shown !== section) setShown(section)
  const searchRef = useRef<HTMLInputElement>(null)

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) closeSettings()
      }}
    >
      <DialogContent
        showCloseButton={false}
        initialFocus={searchRef}
        data-motion="window"
        className="flex h-[min(820px,calc(100dvh-48px))] w-[min(1120px,calc(100vw-48px))] max-w-none gap-0 overflow-hidden bg-background p-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">Settings</DialogTitle>
        <SettingsBody section={shown} searchRef={searchRef} />
        <DialogPrimitive.Close
          render={<Button variant="ghost" size="icon-sm" className="absolute top-3.5 right-3.5 text-foreground/70" />}
        >
          <XIcon />
          <span className="sr-only">Close</span>
        </DialogPrimitive.Close>
      </DialogContent>
    </Dialog>
  )
}

function SettingsBody({
  section,
  searchRef,
}: {
  section: string | null
  searchRef: RefObject<HTMLInputElement | null>
}) {
  const { sections, chosen, fallback, hostOffline } = useSettingsSections(section)
  const [query, setQuery] = useState('')
  const current = chosen ?? fallback
  const needle = query.trim().toLowerCase()
  const matches = needle ? sections.filter((item) => matchesQuery(item, needle)) : sections
  const navRef = useRef<HTMLElement>(null)
  const shown = matches.some((item) => item.id === current.id)
  const indicatorRef = useSlidingIndicator({
    containerRef: navRef,
    activeKey: shown ? current.id : null,
    layoutKey: matches.map((item) => item.id).join('|'),
    axis: 'vertical',
  })
  const choose = (id: string) => navigate(`/settings/${id}`, { replace: true })

  return (
    <>
      <aside aria-label="Settings" className="flex w-[248px] shrink-0 flex-col bg-sidebar text-sidebar-foreground">
        <div className="px-2 pt-3">
          <InputGroup className="h-8 bg-card">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              ref={searchRef}
              type="search"
              value={query}
              placeholder="Search settings"
              aria-label="Search settings"
              className="[&::-webkit-search-cancel-button]:hidden"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                // Escape clears a search first; with nothing typed it closes the dialog.
                if (event.key === 'Escape' && query) {
                  event.preventDefault()
                  event.stopPropagation()
                  setQuery('')
                }
                if (event.key === 'Enter' && matches[0]) choose(matches[0].id)
              }}
            />
          </InputGroup>
        </div>

        <nav
          ref={navRef}
          aria-label="Settings sections"
          className="relative flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-2 py-3"
        >
          <div
            ref={indicatorRef}
            aria-hidden
            className="pointer-events-none absolute top-0 left-0 z-0 rounded-lg bg-sidebar-accent opacity-0"
          />
          {matches.map(({ id, label, icon: Icon }) => (
            <NavLink
              key={id}
              href={`#/settings/${id}`}
              icon={Icon}
              active={id === current.id}
              onClick={(event) => {
                event.preventDefault()
                choose(id)
              }}
            >
              {label}
            </NavLink>
          ))}
          {matches.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">No settings match “{query.trim()}”.</p>
          ) : null}
        </nav>

        <UserMenu />
      </aside>

      <main key={current.id} className="min-h-0 min-w-0 flex-1 overflow-y-auto bg-background">
        <div className="mx-auto w-full max-w-[720px] px-8 pt-10 pb-16">
          <h1 className="px-2 text-xl font-semibold tracking-[-0.01em] font-stretch-normal">{current.label}</h1>
          {current.description ? (
            <p className="mt-1 px-2 text-sm text-muted-foreground">{current.description}</p>
          ) : null}
          <div className="mt-6">
            {current.hostScoped && hostOffline && current.id !== 'application' ? (
              <HostOfflineNotice />
            ) : (
              current.render(current.id === normalizedSection(section) ? sectionSubpath(section) : undefined)
            )}
          </div>
        </div>
      </main>
    </>
  )
}

function NavLink({
  href,
  icon: Icon,
  active = false,
  onClick,
  children,
}: {
  href: string
  icon: LucideIcon
  active?: boolean
  onClick?: (event: MouseEvent<HTMLAnchorElement>) => void
  children: ReactNode
}) {
  return (
    <a
      href={href}
      onClick={onClick}
      aria-current={active ? 'page' : undefined}
      className={cn(
        'relative z-1 flex h-8 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors',
        active ? 'font-medium text-foreground' : 'text-foreground/80 hover:bg-surface-hover',
      )}
    >
      <Icon className="size-4 shrink-0 text-foreground/70" aria-hidden="true" />
      {children}
    </a>
  )
}
