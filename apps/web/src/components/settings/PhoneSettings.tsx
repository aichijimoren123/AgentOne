import { useState } from 'react'
import { ArrowUpRight, ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { HostOfflineNotice } from '@/components/chat/HostOfflineNotice'
import { PhoneCircleButton } from '@/components/mobile/phone-controls'
import { MOBILE_SETTINGS_PAGE_STATE, backFromSettings, backToSettingsList, navigate } from '@/hooks/use-hash-route'
import { useAuth } from '@/state/auth-context'
import { LINKS, matchesQuery, useSettingsSections, type Section } from './settings-sections'

/**
 * Settings on a phone (DESIGN.md → Phone → Settings), the way iOS Settings works: `#/settings` is a list of
 * sections under a large title, and each section is a page of its own (`#/settings/<id>`) pushed on top, with a
 * circular Back. Both are phone stack pages: they slide like the rest of the stack and the system Back walks back.
 */
export function PhoneSettings({ section }: { section: string | null }) {
  const { sections, chosen, hostOffline } = useSettingsSections(section)
  // A section this desk does not show (or none) opens the list.
  return chosen ? <SettingsPage section={chosen} hostOffline={hostOffline} /> : <SettingsList sections={sections} />
}

/** Sections in three groups: how the desk runs and looks, what it does, and who you are. */
const GROUPS: string[][] = [
  ['general', 'application', 'appearance'],
  ['models', 'background', 'activity', 'hosts'],
  ['account'],
]

function SettingsList({ sections }: { sections: Section[] }) {
  const { me } = useAuth()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const groups = GROUPS.map((ids) =>
    ids
      .map((id) => sections.find((item) => item.id === id))
      .filter((item): item is Section => Boolean(item))
      .filter((item) => !needle || matchesQuery(item, needle)),
  ).filter((group) => group.length > 0)

  return (
    <div
      data-phone-screen="settings"
      style={{ viewTransitionName: 'phone-page' }}
      className="flex h-dvh flex-col overflow-hidden bg-grouped text-foreground"
    >
      <header className="flex items-center px-2 pt-[max(0.25rem,env(safe-area-inset-top,0px))]">
        <PhoneCircleButton label="Back" onClick={backFromSettings}>
          <ChevronLeft className="size-5" aria-hidden="true" />
        </PhoneCircleButton>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto pb-[max(1.5rem,env(safe-area-inset-bottom,0px))]">
        <h1 className="px-4 pt-2 pb-3 text-large-title font-medium tracking-tight font-stretch-normal">Settings</h1>
        <div className="px-4 pb-2">
          <label className="flex h-11 items-center gap-2 rounded-xl bg-muted px-3">
            <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
            <input
              type="search"
              value={query}
              placeholder="Search settings"
              aria-label="Search settings"
              className="min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>

        {groups.map((group, index) => (
          <ul key={group[0].id} aria-label={index === 0 ? 'Settings' : undefined} className="pt-5">
            {group.map((item) => (
              <SectionRow key={item.id} item={item} detail={item.id === 'account' ? me?.user.email : undefined} />
            ))}
          </ul>
        ))}
        {groups.length === 0 ? (
          <p className="px-4 py-8 text-center text-subhead text-muted-foreground">
            No settings match “{query.trim()}”.
          </p>
        ) : null}

        {needle ? null : (
          <ul className="pt-5">
            {LINKS.map(({ label, href, icon: Icon }) => (
              <li key={href} className="group">
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="flex h-[54px] w-full items-center gap-3 pr-4 pl-5 transition-colors active:bg-foreground/12 active:duration-0"
                >
                  <Icon className="size-[22px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
                  <span className="min-w-0 flex-1 truncate text-body">{label}</span>
                  <ArrowUpRight className="size-[18px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
                </a>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

/** A section row, like a workspace row: icon, name, an optional value, a chevron, and an inset line. */
function SectionRow({ item, detail }: { item: Section; detail?: string }) {
  const Icon = item.icon
  return (
    <li className="group">
      <button
        type="button"
        onClick={() => navigate(`/settings/${item.id}`, { state: MOBILE_SETTINGS_PAGE_STATE })}
        className="flex h-[54px] w-full items-center gap-3 pr-4 pl-5 text-left transition-colors active:bg-foreground/12 active:duration-0"
      >
        <Icon className="size-[22px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
        <span className="flex h-full min-w-0 flex-1 items-center gap-2 border-b border-border-subtle group-last:border-b-0">
          <span className="min-w-0 flex-1 truncate text-body">{item.label}</span>
          {detail ? (
            <span className="min-w-0 max-w-[55%] truncate text-subhead text-muted-foreground">{detail}</span>
          ) : null}
          <ChevronRight className="size-[18px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
        </span>
      </button>
    </li>
  )
}

/** One section's page: a floating bar with Back and the title, the description, then the section's cards. */
function SettingsPage({ section, hostOffline }: { section: Section; hostOffline: boolean }) {
  return (
    <div
      data-phone-screen="settings-page"
      style={{ viewTransitionName: 'phone-page' }}
      className="flex h-dvh flex-col overflow-hidden bg-grouped text-foreground"
    >
      <div className="min-h-0 flex-1 overflow-y-auto pb-[max(2rem,env(safe-area-inset-bottom,0px))]">
        <header className="phone-bar-material sticky top-0 z-10 flex items-center gap-1 px-2 pt-[max(0.25rem,env(safe-area-inset-top,0px))] pb-1">
          <PhoneCircleButton label="Back" onClick={backToSettingsList}>
            <ChevronLeft className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
          <h1 className="min-w-0 flex-1 truncate px-1.5 text-headline text-foreground">{section.label}</h1>
        </header>
        <div className="px-4 pt-2">
          {section.description ? (
            <p className="px-1 pb-5 text-subhead text-muted-foreground">{section.description}</p>
          ) : null}
          {section.hostScoped && hostOffline && section.id !== 'application' ? <HostOfflineNotice /> : section.render()}
        </div>
      </div>
    </div>
  )
}
