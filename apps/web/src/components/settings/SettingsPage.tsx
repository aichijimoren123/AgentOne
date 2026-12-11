import { useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  AppWindow,
  ArrowLeft,
  ArrowUpRight,
  BellRing,
  BookOpen,
  Box,
  Laptop,
  Palette,
  Search,
  Settings,
  User,
  type LucideIcon,
} from 'lucide-react'
import { HostOfflineNotice } from '@/components/chat/HostOfflineNotice'
import { UserMenu } from '@/components/sidebar/UserMenu'
import { Button } from '@/components/ui/button'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { chatRoutePath, navigate } from '@/hooks/use-hash-route'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useSlidingIndicator } from '@/hooks/use-sliding-indicator'
import { cn } from '@/lib/utils'
import { useTerminals } from '@/state/terminal-context'
import { AccountSection } from './AccountSection'
import { ActivitySection } from './ActivitySection'
import { AppearanceSection } from './AppearanceSection'
import { ApplicationSection } from './ApplicationSection'
import { BackgroundSection } from './BackgroundSection'
import { GeneralSection } from './GeneralSection'
import { ModelsSection } from './ModelsSection'
import { TerminalsGroup } from './TerminalsGroup'

type Section = {
  id: string
  label: string
  /** One line under the page title, saying what the section is for. */
  description?: string
  icon: LucideIcon
  /** Extra words the settings search matches, besides the label. */
  keywords: string
  hostScoped?: boolean
  hubOnly?: boolean
  render: () => ReactNode
}

const ALL_SECTIONS: Section[] = [
  {
    id: 'general',
    label: 'General',
    description: 'Permissions for new chats, and how the composer sends.',
    icon: Settings,
    keywords:
      'global permissions preset approval ask auto full access input box queued messages queue send immediately steer send message enter command control return keyboard',
    render: () => <GeneralSection />,
  },
  {
    id: 'application',
    label: 'Application',
    description: 'This browser, the version, and where the desk keeps its data.',
    icon: AppWindow,
    hostScoped: true,
    keywords: 'this browser version storage data pi configuration folder projects workspace',
    render: () => <ApplicationSection />,
  },
  {
    id: 'appearance',
    label: 'Appearance',
    description: 'How the desk looks in this browser.',
    icon: Palette,
    keywords:
      'theme light dark system mode contrast strong increase font google sans text size small large chat conversation steps verbose',
    render: () => <AppearanceSection />,
  },
  {
    id: 'models',
    label: 'Models',
    icon: Box,
    hostScoped: true,
    keywords: 'provider api key login credentials default',
    render: () => <ModelsSection />,
  },
  {
    id: 'background',
    label: 'Background updates',
    icon: BellRing,
    hostScoped: true,
    keywords:
      'wake proactive notifications notify push quiet hours do not disturb limits mute events schedules reminders timers webhooks',
    render: () => <BackgroundSection />,
  },
  {
    id: 'activity',
    label: 'Activity',
    icon: Activity,
    hostScoped: true,
    keywords: 'background tasks commands jobs running events history audit log',
    render: () => <ActivitySection />,
  },
  {
    id: 'hosts',
    label: 'Hosts',
    icon: Laptop,
    hubOnly: true,
    keywords: 'terminals hub machines join bind code add remove rename online offline',
    render: () => <TerminalsGroup />,
  },
  {
    id: 'account',
    label: 'Account',
    icon: User,
    keywords: 'email password change logout sign out browser sessions revoke trust security',
    render: () => <AccountSection />,
  },
]

const LINKS = [{ label: 'pi docs', href: 'https://pi.dev/docs/latest', icon: BookOpen }]

/**
 * Settings in the same frame as chats: a sidebar with Back, search, and sections on the left,
 * the section in a centered column on the right. On phones the sidebar stacks on top.
 */
export function SettingsPage({ section }: { section: string | null }) {
  const { hub, current: activeHost } = useTerminals()
  const [query, setQuery] = useState('')
  const hasHost = !hub || activeHost !== null
  const hostOffline = hub && activeHost !== null && !activeHost.online

  const sections = ALL_SECTIONS.filter((item) => {
    if (item.hubOnly && !hub) return false
    if (item.hostScoped && !hasHost) return false
    return true
  })

  // Support legacy `#/settings/devices` links by mapping to hosts (hub) or account (standalone).
  const normalizedSection = section === 'devices' ? (hub ? 'hosts' : 'account') : section
  // A hub with no host open is about its hosts, so that is where its settings open.
  const fallback = (hub && !activeHost && sections.find((item) => item.id === 'hosts')) || sections[0]
  const current = sections.find((item) => item.id === normalizedSection) ?? fallback
  const needle = query.trim().toLowerCase()
  const matches = needle
    ? sections.filter((item) => `${item.label} ${item.keywords}`.toLowerCase().includes(needle))
    : sections
  const navRef = useRef<HTMLElement>(null)
  const desktopNav = useMediaQuery('(min-width: 768px)')
  const shown = matches.some((item) => item.id === current.id)
  const indicatorRef = useSlidingIndicator({
    containerRef: navRef,
    activeKey: shown ? current.id : null,
    layoutKey: matches.map((item) => item.id).join('|'),
    axis: desktopNav ? 'vertical' : 'horizontal',
  })

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-shell md:flex-row">
      <aside
        aria-label="Settings"
        style={{ viewTransitionName: 'sidebar' }}
        className="flex shrink-0 flex-col border-b border-sidebar-border bg-sidebar text-sidebar-foreground md:w-[272px] md:border-b-0"
      >
        <div className="px-2 pt-3">
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => navigate(chatRoutePath())}
            className="h-8 gap-2 px-2.5 text-sm font-normal text-foreground/75 hover:bg-surface-hover hover:text-foreground"
          >
            <ArrowLeft className="size-4" aria-hidden="true" />
            {hub && !activeHost ? 'Hosts' : 'Back'}
          </Button>
        </div>

        <div className="px-2 pt-2">
          <InputGroup className="h-8 bg-card">
            <InputGroupAddon>
              <Search />
            </InputGroupAddon>
            <InputGroupInput
              type="search"
              value={query}
              placeholder="Search settings"
              aria-label="Search settings"
              className="[&::-webkit-search-cancel-button]:hidden"
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Escape') setQuery('')
                if (event.key === 'Enter' && matches[0]) navigate(`/settings/${matches[0].id}`)
              }}
            />
          </InputGroup>
        </div>

        <nav
          ref={navRef}
          aria-label="Settings sections"
          className="relative flex scroll-fade-x scrollbar-none gap-0.5 overflow-x-auto px-2 py-3 md:scroll-fade-none md:flex-col md:overflow-visible"
        >
          <div
            ref={indicatorRef}
            aria-hidden
            className="pointer-events-none absolute top-0 left-0 z-0 rounded-lg bg-sidebar-accent opacity-0"
          />
          {matches.map(({ id, label, icon: Icon }) => (
            <NavLink key={id} href={`#/settings/${id}`} icon={Icon} active={id === current.id}>
              {label}
            </NavLink>
          ))}
          {matches.length === 0 ? (
            <p className="px-3 py-2 text-sm text-muted-foreground">No settings match “{query.trim()}”.</p>
          ) : null}
          {needle
            ? null
            : LINKS.map(({ label, href, icon }) => (
                <NavLink key={href} href={href} icon={icon} external>
                  {label}
                </NavLink>
              ))}
        </nav>

        <div className="mt-auto hidden md:block">
          <UserMenu />
        </div>
      </aside>

      <main
        style={{ viewTransitionName: 'vessel' }}
        className="min-h-0 flex-1 overflow-y-auto bg-background md:my-2 md:mr-2 md:rounded-(--radius-surface) md:border md:border-border"
      >
        <div className="mx-auto w-full max-w-[760px] px-4 pt-8 pb-16 sm:px-6 md:pt-14">
          <h1 className="px-2 text-xl font-semibold tracking-[-0.01em] font-stretch-normal">{current.label}</h1>
          {current.description ? (
            <p className="mt-1 px-2 text-sm text-muted-foreground">{current.description}</p>
          ) : null}
          <div className="mt-6">
            {current.hostScoped && hostOffline && current.id !== 'application' ? (
              <HostOfflineNotice />
            ) : (
              current.render()
            )}
          </div>
        </div>
      </main>
    </div>
  )
}

function NavLink({
  href,
  icon: Icon,
  active = false,
  external = false,
  children,
}: {
  href: string
  icon: LucideIcon
  active?: boolean
  external?: boolean
  children: ReactNode
}) {
  return (
    <a
      href={href}
      aria-current={active ? 'page' : undefined}
      target={external ? '_blank' : undefined}
      rel={external ? 'noreferrer' : undefined}
      className={cn(
        'relative z-1 flex h-8 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-sm transition-colors',
        active ? 'font-medium text-foreground' : 'text-foreground/80 hover:bg-surface-hover',
      )}
    >
      <Icon className="size-4 shrink-0 text-foreground/70" aria-hidden="true" />
      {children}
      {external ? <ArrowUpRight className="size-3 text-muted-foreground" aria-hidden="true" /> : null}
    </a>
  )
}
