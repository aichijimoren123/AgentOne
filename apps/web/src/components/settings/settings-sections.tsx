import type { ReactNode } from 'react'
import {
  Activity,
  AppWindow,
  BellRing,
  Blocks,
  Box,
  FolderGit2,
  GitPullRequestArrow,
  Laptop,
  Palette,
  Settings,
  User,
  type LucideIcon,
} from 'lucide-react'
import { useTerminals } from '@/state/terminal-context'
import { AccountSection } from './AccountSection'
import { ActivitySection } from './ActivitySection'
import { AppearanceSection } from './AppearanceSection'
import { ApplicationSection } from './ApplicationSection'
import { BackgroundSection } from './BackgroundSection'
import { GeneralSection } from './GeneralSection'
import { GitHubSection } from './GitHubSection'
import { ModelsSection } from './ModelsSection'
import { RichRepliesGroup } from './RichRepliesGroup'
import { TerminalsGroup } from './TerminalsGroup'
import { WorktreesSection } from './WorktreesSection'
import { AppsSection } from './AppsSection'

export type Section = {
  id: string
  label: string
  /** One line under the page title, saying what the section is for. */
  description?: string
  icon: LucideIcon
  /** Extra words the settings search matches, besides the label. */
  keywords: string
  hostScoped?: boolean
  hubOnly?: boolean
  /**
   * Left out of the list and the search while the feature is not in use; its code and tests stay, and a
   * direct link (`#/settings/<id>`) still opens it.
   */
  hidden?: boolean
  /** `subpath` is what a link names after the section (`#/settings/apps/mcp:notion` gives `mcp:notion`). */
  render: (subpath?: string) => ReactNode
}

export const ALL_SECTIONS: Section[] = [
  {
    id: 'general',
    label: 'General',
    description: 'Permissions for new chats, how the composer sends, and how the agent replies.',
    icon: Settings,
    keywords:
      'global permissions preset approval ask auto full access input box queued messages queue send immediately steer send message enter command control return keyboard rich replies cards tables ui',
    render: () => (
      <>
        <GeneralSection />
        <RichRepliesGroup />
      </>
    ),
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
    id: 'apps',
    label: 'Apps',
    description: 'MCP servers and Agent Plugins connected on this host.',
    icon: Blocks,
    hostScoped: true,
    keywords: 'apps connectors connect mcp servers plugins integrations notion linear figma github skills',
    render: (subpath) => <AppsSection subpath={subpath} />,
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
    hidden: true,
    keywords:
      'wake proactive notifications notify push quiet hours do not disturb limits mute events schedules reminders timers webhooks',
    render: () => <BackgroundSection />,
  },
  {
    id: 'activity',
    label: 'Activity',
    icon: Activity,
    hostScoped: true,
    hidden: true,
    keywords: 'background tasks commands jobs running events history audit log',
    render: () => <ActivitySection />,
  },
  {
    id: 'worktrees',
    label: 'Worktrees',
    description: 'The space chats’ worktrees take on disk, and freeing it.',
    icon: FolderGit2,
    hostScoped: true,
    keywords: 'worktree git branch storage disk space size free clean up release delete idle automatic',
    render: () => <WorktreesSection />,
  },
  {
    id: 'github',
    label: 'GitHub',
    description: 'The token this host reads chats’ pull requests with.',
    icon: GitPullRequestArrow,
    hostScoped: true,
    keywords: 'github pull request pr token personal access code review view pr connect',
    render: () => <GitHubSection />,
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

/**
 * The sections this desk shows, shared by the desktop sidebar and the phone list: hub-only ones on a hub,
 * host-scoped ones only with a host open, hidden ones nowhere (`available` still has them, for direct links).
 * A hub with no host open lands on Hosts.
 */
export function useSettingsSections(section: string | null) {
  const { hub, current: activeHost } = useTerminals()
  const hasHost = !hub || activeHost !== null
  const hostOffline = hub && activeHost !== null && !activeHost.online
  const available = ALL_SECTIONS.filter((item) => {
    if (item.hubOnly && !hub) return false
    if (item.hostScoped && !hasHost) return false
    return true
  })
  const sections = available.filter((item) => !item.hidden)
  // Support legacy `#/settings/devices` links by mapping to hosts (hub) or account (standalone).
  // `#/settings/apps/<item>` opens the Apps section on that app. The rest of the path is the section's.
  const sectionId = normalizedSection(section)
  const normalized = sectionId === 'devices' ? (hub ? 'hosts' : 'account') : sectionId
  const fallback = (hub && !activeHost && sections.find((item) => item.id === 'hosts')) || sections[0]
  const chosen = available.find((item) => item.id === normalized) ?? null
  return { sections, available, chosen, fallback, hub, activeHost, hostOffline }
}

/** The section id in a settings route, which may carry a subpath (`apps/mcp:notion`). */
export function normalizedSection(section: string | null) {
  return section?.split('/')[0] ?? null
}

/** What a settings route names after the section id, or `''`. */
export function sectionSubpath(section: string | null) {
  return section?.split('/').slice(1).join('/') ?? ''
}

/** Every word the settings search matches for a section. */
export function matchesQuery(item: Section, needle: string) {
  return `${item.label} ${item.keywords}`.toLowerCase().includes(needle)
}
