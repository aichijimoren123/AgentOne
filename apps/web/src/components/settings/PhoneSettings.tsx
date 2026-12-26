import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { HostOfflineNotice } from '@/components/chat/HostOfflineNotice'
import { APPROVAL_MODE_OPTIONS } from '@/components/composer/approval-modes'
import { PhoneCircleButton, PhoneDoneButton, PhoneSwitchTrack } from '@/components/mobile/phone-controls'
import { Sheet } from '@/components/common/Sheet'
import { chatRoutePath, navigate } from '@/hooks/use-hash-route'
import { cn } from '@/lib/utils'
import { useAuth } from '@/state/auth-context'
import { usePrefs } from '@/state/prefs'
import { currentStack, sheetPageFor, useSettingsSheet, type SettingsSheetPage } from '@/state/settings-sheet'
import { useAppsRow } from './apps-data'
import { PhoneAccount } from './PhoneAccount'
import { PhoneApps } from './PhoneApps'
import { PhoneBackground } from './PhoneBackground'
import { PhoneGitHub } from './PhoneGitHub'
import { PhoneModels } from './PhoneModels'
import { useRichReplies } from './rich-replies-data'
import { PhoneSheetNavContext, type PhoneSheetNav } from './phone-sheet-nav'
import { useSettingsSections, type Section } from './settings-sections'

/**
 * Sections with pages built for the phone (DESIGN.md → Phone → Forms): one thing per page, collections and forms
 * on pages of their own. Other sections show their desktop layout, which reflows to the phone's width.
 */
const PHONE_SECTIONS: Record<string, (props: { subpath: string }) => ReactNode> = {
  apps: PhoneApps,
  models: PhoneModels,
  account: PhoneAccount,
  background: PhoneBackground,
  github: PhoneGitHub,
}

/**
 * A settings route on a phone (`#/settings`, `#/settings/<id>`, from a link or a reload): Settings is a sheet
 * there, so open it on that page over the workspace and put the workspace back in the URL.
 */
export function PhoneSettingsRoute({ section }: { section: string | null }) {
  useEffect(() => {
    // One tick later: on a fresh load this effect runs before the parents' route listeners are attached
    // (children's effects run first), and a URL change they miss would leave this page up and the sheet unmounted.
    const timer = window.setTimeout(() => {
      navigate(chatRoutePath(), { replace: true })
      useSettingsSheet.getState().show(sheetPageFor(section))
    }, 0)
    return () => window.clearTimeout(timer)
  }, [section])
  return <div className="h-dvh bg-grouped" />
}

/** History entries the sheet pushes: 1 for the sheet, one more for each page opened inside it. */
const SHEET_STATE = 'settingsSheet'

function sheetDepth(): number {
  const value = (history.state as Record<string, unknown> | null)?.[SHEET_STATE]
  return typeof value === 'number' ? value : 0
}

function pushSheetEntry(depth: number) {
  history.pushState({ ...history.state, [SHEET_STATE]: depth }, '', location.href)
}

type OptionPage = {
  title: string
  options: { value: string; title: string; description?: string; caution?: boolean }[]
  value: string
  onChoose: (value: string) => void
}

/**
 * Settings on a phone (DESIGN.md → Phone → Settings): a large sheet over the page, opened from the account
 * avatar, the way ChatGPT and the App Store do it. The list puts the settings themselves first, each with its
 * current value: the account, Chat, Appearance, Agent, About. A row with a value opens a choice list; a row
 * for a bigger section opens that section. Both are pages inside the sheet with Back and Done. The system Back
 * walks back inside the sheet, then closes it.
 */
export function PhoneSettingsSheet() {
  const { open, page, stack: rawStack, close } = useSettingsSheet()
  const stack = currentStack({ page, stack: rawStack })
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null)
  const { sections, available, hostOffline } = useSettingsSections(null)
  const appsRow = useAppsRow()
  const connectedApps = appsRow.value
  const prefs = usePrefs()
  const wasOpen = useRef(false)
  const [prevNav, setPrevNav] = useState<{
    page: SettingsSheetPage
    depth: number
    direction: 'forward' | 'back'
  }>({
    page,
    depth: stack.length,
    direction: 'forward',
  })
  let pageDirection = prevNav.direction
  if (prevNav.page !== page) {
    pageDirection = stack.length < prevNav.depth || page === 'root' ? 'back' : 'forward'
    setPrevNav({ page, depth: stack.length, direction: pageDirection })
  }

  // History: an entry when the sheet opens, another for a page inside it, so the system Back walks back.
  useEffect(() => {
    if (open && !wasOpen.current && sheetDepth() === 0) pushSheetEntry(1)
    if (!open && wasOpen.current && sheetDepth() > 0) history.go(-sheetDepth())
    wasOpen.current = open
  }, [open])

  useEffect(() => {
    if (!open) return
    // The page the sheet opened over. A late hashchange for that same URL (the browser's own, after a deep link
    // was redirected here) is not a navigation away.
    const openedOver = location.hash
    function onPopState() {
      const depth = sheetDepth()
      if (depth === 0) useSettingsSheet.getState().close()
      else useSettingsSheet.getState().unwindTo(depth)
    }
    // A link inside a section that opens another page (a chat, say) leaves Settings behind.
    function onHashChange() {
      if (location.hash !== openedOver) useSettingsSheet.getState().close()
    }
    window.addEventListener('popstate', onPopState)
    window.addEventListener('hashchange', onHashChange)
    return () => {
      window.removeEventListener('popstate', onPopState)
      window.removeEventListener('hashchange', onHashChange)
    }
  }, [open])

  /** Opens a page inside the sheet, with a history entry of its own so the system Back returns here. */
  function openPage(next: SettingsSheetPage, title?: string) {
    const depth = Math.max(1, sheetDepth()) + 1
    pushSheetEntry(depth)
    useSettingsSheet.getState().push({ page: next, depth, title })
  }

  /**
   * Back this many pages. Pages with history entries of their own go back through history (popstate unwinds the
   * stack); the page a deep link opened shares the sheet's entry and just leaves the stack.
   */
  function back(count = 1) {
    const leaving = stack.slice(-count)
    const entries = leaving.filter((entry) => entry.depth > 1).length
    if (entries > 0) history.go(-entries)
    else useSettingsSheet.getState().pop(count)
  }

  /** Closes Settings, then runs `then`, so the sheet's history goes before the new page. */
  function leave(then: () => void) {
    const depth = sheetDepth()
    if (depth === 0) {
      back()
      then()
      return
    }
    let done = false
    const finish = () => {
      if (done) return
      done = true
      window.removeEventListener('popstate', finish)
      window.clearTimeout(timer)
      then()
    }
    window.addEventListener('popstate', finish)
    const timer = window.setTimeout(finish, 400)
    history.go(-depth)
  }

  const options: Record<string, OptionPage> = {
    permission: {
      title: 'Permission Preset',
      value: prefs.defaultApproval,
      options: APPROVAL_MODE_OPTIONS.map((option) => ({
        value: option.value,
        title: option.title,
        description: option.description,
        caution: option.caution,
      })),
      onChoose: (value) => prefs.set('defaultApproval', value as typeof prefs.defaultApproval),
    },
    'mid-turn': {
      title: 'Queued Messages',
      value: prefs.midTurn,
      options: [
        {
          value: 'queue',
          title: 'Queue',
          description: 'A message sent while the agent works waits for the end of the turn.',
        },
        {
          value: 'steer',
          title: 'Send Immediately',
          description: 'A message sent while the agent works goes into the turn now.',
        },
      ],
      onChoose: (value) => prefs.set('midTurn', value as typeof prefs.midTurn),
    },
    theme: {
      title: 'Theme',
      value: prefs.theme,
      options: [
        { value: 'system', title: 'System', description: "Follows your device's light or dark setting." },
        { value: 'light', title: 'Light' },
        { value: 'dark', title: 'Dark' },
      ],
      onChoose: (value) => prefs.set('theme', value as typeof prefs.theme),
    },
    'text-size': {
      title: 'Text Size',
      value: prefs.textSize,
      options: [
        { value: 'small', title: 'Small' },
        { value: 'default', title: 'Default' },
        { value: 'large', title: 'Large' },
      ],
      onChoose: (value) => prefs.set('textSize', value as typeof prefs.textSize),
    },
    font: {
      title: 'Font',
      value: prefs.font,
      options: [
        { value: 'default', title: 'Default', description: 'The system font on a phone, Google Sans on a computer.' },
        { value: 'google', title: 'Google Sans' },
        { value: 'inter', title: 'Inter' },
        { value: 'system', title: 'System' },
      ],
      onChoose: (value) => prefs.set('font', value as typeof prefs.font),
    },
  }

  const optionId = page.startsWith('option:') ? page.slice('option:'.length) : null
  const sectionPath = page.startsWith('section:') ? page.slice('section:'.length) : null
  const [sectionId = null, ...subparts] = sectionPath?.split('/') ?? []
  const subpath = subparts.join('/')
  const option = optionId ? options[optionId] : undefined
  const section = sectionId ? available.find((item) => item.id === sectionId) : undefined
  const PhoneSection = section ? PHONE_SECTIONS[section.id] : undefined
  const sub = Boolean(option || section)
  // A pushed page carries its title; a page a link opened directly (the composer's Connect) asks its section.
  const linkedTitle = subpath && section?.id === 'apps' ? appsRow.titleFor(subpath) : undefined
  const title =
    (subpath ? (stack.at(-1)?.title ?? linkedTitle) : undefined) ?? option?.title ?? section?.label ?? 'Settings'
  const nav: PhoneSheetNav = {
    push: (path, pageTitle) => section && openPage(`section:${section.id}/${path}`, pageTitle),
    back,
    barSlot,
    up: () => {
      if (stack.length <= 1 && section) useSettingsSheet.getState().setPage(`section:${section.id}`)
      else back()
    },
    leave,
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
      title={title}
      surface="grouped"
      pageKey={page}
      pageDirection={pageDirection}
      leading={
        sub ? (
          <PhoneCircleButton label="Back" onClick={() => back()}>
            <ChevronLeft className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
        ) : undefined
      }
      action={
        sub ? (
          // A page's own button (Save) goes in the slot and takes Done's place: Back and Save, never all three.
          <div className="flex items-center has-[[data-bar-action]]:[&_[data-done]]:hidden">
            <span ref={setBarSlot} className="contents" />
            <PhoneDoneButton data-done="" onClick={close} />
          </div>
        ) : undefined
      }
    >
      {option ? (
        <OptionList
          option={option}
          onChoose={(value) => {
            option.onChoose(value)
            back()
          }}
        />
      ) : section && PhoneSection ? (
        <PhoneSheetNavContext.Provider value={nav}>
          {section.hostScoped && hostOffline ? (
            <div className="px-sheet pt-1 pb-8">
              <HostOfflineNotice />
            </div>
          ) : (
            <PhoneSection subpath={subpath} />
          )}
        </PhoneSheetNavContext.Provider>
      ) : section ? (
        <PhoneSheetNavContext.Provider value={nav}>
          <div className="px-sheet pt-1 pb-8">
            {section.description ? (
              <p className="px-1 pb-5 text-subhead text-muted-foreground">{section.description}</p>
            ) : null}
            {section.hostScoped && hostOffline && section.id !== 'application' ? (
              <HostOfflineNotice />
            ) : (
              section.render()
            )}
          </div>
        </PhoneSheetNavContext.Provider>
      ) : (
        <SettingsRoot
          sections={sections}
          options={options}
          values={{ apps: connectedApps }}
          onOpen={(next) => openPage(next)}
        />
      )}
    </Sheet>
  )
}

type RootRow = {
  id: string
  label: string
  words: string
  value?: string
  caution?: boolean
  /** A switch instead of a chevron. */
  toggle?: { checked: boolean; onChange: (checked: boolean) => void }
  page?: SettingsSheetPage
}

function SettingsRoot({
  sections,
  options,
  values,
  onOpen,
}: {
  sections: Section[]
  options: Record<string, OptionPage>
  values: Record<string, string | undefined>
  onOpen: (page: SettingsSheetPage) => void
}) {
  const { me } = useAuth()
  const prefs = usePrefs()
  const [query, setQuery] = useState('')
  const needle = query.trim().toLowerCase()
  const has = (id: string) => sections.some((item) => item.id === id)
  const valueOf = (id: string) => {
    const page = options[id]
    return page.options.find((item) => item.value === page.value)
  }
  const sectionRow = (id: string): RootRow | null => {
    const item = sections.find((entry) => entry.id === id)
    return item ? { id, label: item.label, words: item.keywords, value: values[id], page: `section:${id}` } : null
  }
  const permission = valueOf('permission')
  const richReplies = useRichReplies()
  const richRepliesRow: RootRow | null =
    richReplies.enabled === null
      ? null
      : {
          id: 'rich-replies',
          label: 'Rich Replies',
          words: 'cards metrics tables ui interface answer',
          toggle: { checked: richReplies.enabled, onChange: (on) => void richReplies.change(on) },
        }

  /** `error` shows under the card in red. */
  const groups: { label: string; rows: (RootRow | null)[]; error?: string | null }[] = [
    {
      label: 'Chat',
      rows: [
        {
          id: 'permission',
          label: 'Permission Preset',
          words: 'global permissions approval ask auto full access new chat',
          value: APPROVAL_MODE_OPTIONS.find((item) => item.value === prefs.defaultApproval)?.pillLabel,
          caution: permission?.caution,
          page: 'option:permission',
        },
        {
          id: 'mid-turn',
          label: 'Queued Messages',
          words: 'queue send immediately steer input box',
          value: valueOf('mid-turn')?.title,
          page: 'option:mid-turn',
        },
        {
          id: 'steps',
          label: 'Keep Steps Open',
          words: 'conversation steps verbose worked for trace',
          toggle: {
            checked: prefs.steps === 'verbose',
            onChange: (on) => prefs.set('steps', on ? 'verbose' : 'default'),
          },
        },
      ],
    },
    {
      label: 'Appearance',
      rows: [
        {
          id: 'theme',
          label: 'Theme',
          words: 'appearance light dark system mode',
          value: valueOf('theme')?.title,
          page: 'option:theme',
        },
        {
          id: 'text-size',
          label: 'Text Size',
          words: 'font size small large chat',
          value: valueOf('text-size')?.title,
          page: 'option:text-size',
        },
        {
          id: 'font',
          label: 'Font',
          words: 'google sans inter system typeface',
          value: valueOf('font')?.title,
          page: 'option:font',
        },
        {
          id: 'contrast',
          label: 'Increase Contrast',
          words: 'contrast strong accessibility',
          toggle: {
            checked: prefs.contrast === 'strong',
            onChange: (on) => prefs.set('contrast', on ? 'strong' : 'default'),
          },
        },
      ],
    },
    {
      label: 'Agent',
      rows: [
        ...['apps', 'models'].map(sectionRow),
        richRepliesRow,
        ...['worktrees', 'github', 'hosts'].map(sectionRow),
      ],
      error: richReplies.error,
    },
    {
      label: 'About',
      rows: [has('application') ? sectionRow('application') : null],
    },
  ]

  const visible = groups
    .map((group) => ({
      label: group.label,
      error: group.error,
      rows: group.rows.filter((row): row is RootRow => {
        if (!row) return false
        return !needle || `${row.label} ${row.words}`.toLowerCase().includes(needle)
      }),
    }))
    .filter((group) => group.rows.length > 0)

  return (
    <div className="px-sheet pb-8">
      <label className="mb-4 flex h-11 items-center gap-2 rounded-xl bg-control-fill px-3">
        <Search className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          value={query}
          placeholder="Search"
          aria-label="Search settings"
          className="min-w-0 flex-1 bg-transparent text-body text-foreground outline-none placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
          onChange={(event) => setQuery(event.target.value)}
        />
      </label>

      {needle || !me ? null : (
        <Card>
          <li>
            <button
              type="button"
              onClick={() => onOpen('section:account')}
              className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors active:bg-foreground/12 active:duration-0"
            >
              <span className="flex size-12 shrink-0 items-center justify-center rounded-full bg-control-fill text-title-3 font-medium text-secondary-foreground">
                {Array.from((me.user.displayName || me.user.email).trim())[0]?.toUpperCase() ?? '?'}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-body">{me.user.displayName || me.user.email}</span>
                <span className="truncate text-footnote text-muted-foreground">
                  {me.user.displayName ? me.user.email : 'Account, password, and signed-in browsers'}
                </span>
              </span>
              <ChevronRight className="size-[18px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
            </button>
          </li>
        </Card>
      )}

      {visible.map((group) => (
        <section key={group.label} className="pt-6">
          <h3 className="px-4 pb-1.5 text-subhead text-muted-foreground">{group.label}</h3>
          <Card label={group.label}>
            {group.rows.map((row) => (
              <Row key={row.id} row={row} onOpen={onOpen} />
            ))}
          </Card>
          {group.error ? (
            <p role="alert" className="px-4 pt-1.5 text-footnote text-destructive">
              {group.error}
            </p>
          ) : null}
        </section>
      ))}
      {visible.length === 0 ? (
        <p className="py-8 text-center text-subhead text-muted-foreground">No settings match “{query.trim()}”.</p>
      ) : null}
    </div>
  )
}

/** iOS inset grouped: rows on a white card over the grouped background. */
function Card({ label, children }: { label?: string; children: ReactNode }) {
  return (
    <ul aria-label={label} className="smooth-clip overflow-hidden rounded-(--radius-card) bg-card">
      {children}
    </ul>
  )
}

/** A row: name, then a value and chevron, or a switch. The line starts at the name. */
function Row({ row, onOpen }: { row: RootRow; onOpen: (page: SettingsSheetPage) => void }) {
  const line =
    'flex min-h-12 min-w-0 flex-1 items-center gap-2 border-b border-border-subtle py-2 mr-4 group-last:border-b-0'
  const rowClass =
    'flex w-full items-stretch pl-4 text-left transition-colors select-none active:bg-foreground/12 active:duration-0'
  const name = <span className="min-w-0 flex-1 truncate text-body">{row.label}</span>

  if (row.toggle) {
    const { checked, onChange } = row.toggle
    return (
      <li className="group">
        <button
          type="button"
          role="switch"
          aria-checked={checked}
          onClick={() => onChange(!checked)}
          className={rowClass}
        >
          <span className={line}>
            {name}
            <PhoneSwitchTrack checked={checked} />
          </span>
        </button>
      </li>
    )
  }
  return (
    <li className="group">
      <button type="button" onClick={() => row.page && onOpen(row.page)} className={rowClass}>
        <span className={line}>
          {name}
          {row.value ? (
            <span className={cn('shrink-0 text-body', row.caution ? 'text-destructive' : 'text-muted-foreground')}>
              {row.value}
            </span>
          ) : null}
          <ChevronRight className="size-[18px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
        </span>
      </button>
    </li>
  )
}

/** A choice page: the options on one card, a check on the chosen one; a tap chooses and goes back. */
function OptionList({ option, onChoose }: { option: OptionPage; onChoose: (value: string) => void }) {
  return (
    <div className="px-sheet pt-1 pb-8">
      <Card label={option.title}>
        {option.options.map((item) => {
          const selected = item.value === option.value
          return (
            <li key={item.value} className="group">
              <button
                type="button"
                aria-pressed={selected}
                onClick={() => onChoose(item.value)}
                className="flex w-full items-stretch pl-4 text-left transition-colors select-none active:bg-foreground/12 active:duration-0"
              >
                <span className="flex min-h-12 min-w-0 flex-1 items-center gap-3 border-b border-border-subtle py-2.5 mr-4 group-last:border-b-0">
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className={cn('text-body', item.caution && 'text-destructive')}>{item.title}</span>
                    {item.description ? (
                      <span className="text-footnote text-muted-foreground">{item.description}</span>
                    ) : null}
                  </span>
                  {selected ? (
                    <Check
                      className={cn('size-5 shrink-0', item.caution ? 'text-destructive' : 'text-accent-blue')}
                      aria-hidden="true"
                    />
                  ) : null}
                </span>
              </button>
            </li>
          )
        })}
      </Card>
    </div>
  )
}
