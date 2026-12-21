import { useEffect, useRef, useState, type ReactNode } from 'react'
import { Check, ChevronLeft, ChevronRight, Image, Paperclip, Plug, Sparkles, type LucideIcon } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { Sheet } from '@/components/common/Sheet'
import { PhoneCircleButton, PhoneDoneButton } from '@/components/mobile/phone-controls'
import { appsPageTitle } from '@/components/settings/apps-data'
import { PhoneApps } from '@/components/settings/PhoneApps'
import { PhoneSheetNavContext, type PhoneSheetNav } from '@/components/settings/phone-sheet-nav'
import { Switch } from '@/components/ui/switch'
import { useSheetHistory } from '@/hooks/use-sheet-history'
import { cn } from '@/lib/utils'
import type { ApprovalMode, McpServer } from '@/types'
import { APPROVAL_MODE_OPTIONS } from './approval-modes'

/**
 * The phone composer's "+" (DESIGN.md → Phone → Chat). One Add list: Photos, Files (when offered), Skills,
 * MCP Servers and Permissions. Skills, MCP Servers and Permissions open a page of their own inside the same sheet,
 * with Back on the left and Done on the right. MCP Servers' Connect Apps… and Connect open Apps (`PhoneApps`, the
 * same pages as Settings → Apps) further inside it, so connecting an app never leaves the chat. Each page has a
 * history entry of its own: the system Back walks back, then closes the sheet. There are no modes and no command
 * search: commands and prompts are still typed after "/".
 */

export type ContextSkill = { name: string; description: string; scope: 'user' | 'project' }
export type ContextPage = 'root' | 'skills' | 'mcp' | 'permissions'

type ContextSheetProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Which page shows when the sheet opens. `/permissions` opens straight to Permissions. */
  initialPage?: ContextPage
  /** Why images cannot be attached now (the model reads none), or null. */
  attachDisabledReason: string | null
  onAttach: () => void
  /** Any file, for the agent to read from the chat's folder (docs/plan/file-attachments.md §6). No row without it. */
  onAttachFiles?: () => void
  /** Why no more files can be attached now, or null. */
  filesDisabledReason?: string | null
  skills: ContextSkill[]
  skillsLoading: boolean
  /** Puts `/skill:<name> ` in the message. */
  onChooseSkill: (name: string) => void
  loadMcpServers: () => Promise<McpServer[]>
  setMcpServerEnabled: (server: McpServer, enabled: boolean) => Promise<McpServer[]>
  /**
   * Where a server that needs signing in is connected, inside the sheet: its Apps page (`sign-in/notion`), or null
   * for one Apps does not hold (a project's, a plugin's). Without it, or for null, `onConnectMcp` takes it.
   */
  appsPageFor?: (server: McpServer) => string | null
  /** A server Apps does not hold: the sheet closes and this opens where it is connected (Plugins → MCPs). */
  onConnectMcp: (server: McpServer) => void
  approvalMode: ApprovalMode
  onApprovalModeChange: (mode: ApprovalMode) => void
}

/** A page above the Add list: one of its own, or a page of Apps (`subpath` '' is the Apps list). */
type Page = { page: 'skills' | 'mcp' | 'permissions' } | { page: 'apps'; subpath: string; title: string }
type Entry = Page & { depth: number }

const TITLES: Record<ContextPage, string> = {
  root: 'Context',
  skills: 'Skills',
  mcp: 'MCP Servers',
  permissions: 'Permissions',
}

/** The sheet's history entries carry their depth under this key (`useSheetHistory`). */
const SHEET_STATE = 'contextSheet'

function entryKey(entry: Entry | undefined) {
  if (!entry) return 'root'
  return entry.page === 'apps' ? `apps/${entry.subpath}` : entry.page
}

export function ContextSheet(props: ContextSheetProps) {
  const { open, onOpenChange, initialPage = 'root' } = props
  // The page opened with the sheet shares its history entry (depth 1); each page opened after gets its own.
  const initialStack = (): Entry[] => (initialPage === 'root' ? [] : [{ page: initialPage, depth: 1 }])
  const [stack, setStack] = useState<Entry[]>(initialStack)
  const [pageDirection, setPageDirection] = useState<'forward' | 'back'>('forward')
  const [wasOpen, setWasOpen] = useState(open)
  const [servers, setServers] = useState<McpServer[] | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null)

  // Reset only when reopening so the 450ms closing animation keeps showing the current subpage.
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setStack(initialStack())
      setPageDirection('forward')
      setServerError(null)
    }
  }

  const sheetHistory = useSheetHistory(SHEET_STATE, open, (depth) => {
    if (depth === 0) {
      onOpenChange(false)
      return
    }
    setPageDirection('back')
    setStack((current) => current.filter((entry) => entry.depth <= depth))
  })

  const top = stack.at(-1)
  const page = top?.page ?? 'root'

  function push(entry: Page) {
    const depth = sheetHistory.pushPage()
    setPageDirection('forward')
    setStack((current) => [...current, { ...entry, depth }])
  }

  /**
   * Back this many pages. The page shows at once; the history entries of the pages left go too, so the system Back
   * and Forward agree (their popstate then finds the stack already there).
   */
  function back(count = 1) {
    if (count <= 0 || stack.length === 0) return
    const entries = stack.slice(-count).filter((entry) => entry.depth > 1).length
    setPageDirection('back')
    setStack((current) => current.slice(0, Math.max(0, current.length - count)))
    if (entries > 0) history.go(-entries)
  }

  const { loadMcpServers } = props
  const reloadServers = useRef(() => {})
  useEffect(() => {
    if (!open) return
    let cancelled = false
    const load = () =>
      loadMcpServers()
        .then((list) => {
          if (!cancelled) setServers(list)
        })
        .catch((reason: unknown) => {
          if (!cancelled) setServerError(errorMessage(reason, 'Could not load the MCP servers.'))
        })
    reloadServers.current = () => void load()
    void load()
    return () => {
      cancelled = true
      reloadServers.current = () => {}
    }
  }, [open, loadMcpServers])

  // Back on MCP Servers from Apps: what was just connected shows in the list.
  const lastPage = useRef(page)
  useEffect(() => {
    if (lastPage.current === 'apps' && page === 'mcp') reloadServers.current()
    lastPage.current = page
  }, [page])

  function close() {
    onOpenChange(false)
  }

  async function toggle(server: McpServer, enabled: boolean) {
    setBusy(server.name)
    setServerError(null)
    // Flip at once; the server's answer (or the old list on failure) settles it.
    setServers((list) => list?.map((item) => (item.name === server.name ? { ...item, enabled } : item)) ?? list)
    try {
      setServers(await props.setMcpServerEnabled(server, enabled))
    } catch (reason) {
      setServers((list) => list?.map((item) => (item.name === server.name ? server : item)) ?? list)
      setServerError(errorMessage(reason, `Could not switch ${server.name}.`))
    } finally {
      setBusy(null)
    }
  }

  function connect(server: McpServer) {
    const subpath = props.appsPageFor?.(server) ?? null
    if (subpath === null) {
      close()
      props.onConnectMcp(server)
      return
    }
    push({ page: 'apps', subpath, title: appsPageTitle(subpath, []) ?? 'Apps' })
  }

  const nav: PhoneSheetNav = {
    push: (path, title) => push({ page: 'apps', subpath: path, title }),
    back,
    barSlot,
    // A finished sign-in goes back to the page it came from: Apps, or MCP Servers with the server now connected.
    up: () => back(),
    leave: (then) => sheetHistory.leave(then),
  }

  const mode = APPROVAL_MODE_OPTIONS.find((option) => option.value === props.approvalMode) ?? APPROVAL_MODE_OPTIONS[0]
  const sub = page !== 'root'

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={top?.page === 'apps' ? top.title : TITLES[top?.page ?? 'root']}
      surface={page === 'apps' ? 'grouped' : 'popover'}
      pageKey={entryKey(top)}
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
          // An Apps page's own button (Connect, Finish) goes in the slot and takes Done's place.
          <div className="flex items-center has-[[data-bar-action]]:[&_[data-done]]:hidden">
            <span ref={setBarSlot} className="contents" />
            <PhoneDoneButton data-done="" onClick={close} />
          </div>
        ) : undefined
      }
    >
      {page === 'root' ? (
        <Section label="Add">
          <Row
            icon={Image}
            label="Photos"
            detail={props.attachDisabledReason}
            disabled={props.attachDisabledReason !== null}
            onClick={() => {
              close()
              props.onAttach()
            }}
          />
          {props.onAttachFiles ? (
            <Row
              icon={Paperclip}
              label="Files"
              detail={props.filesDisabledReason ?? null}
              disabled={Boolean(props.filesDisabledReason)}
              onClick={() => {
                close()
                props.onAttachFiles?.()
              }}
            />
          ) : null}
          <Row
            icon={Sparkles}
            label="Skills"
            value={props.skillsLoading ? null : String(props.skills.length)}
            more
            onClick={() => push({ page: 'skills' })}
          />
          <Row
            icon={Plug}
            label="MCP Servers"
            value={servers ? String(servers.length) : null}
            more
            onClick={() => push({ page: 'mcp' })}
          />
          <Row
            icon={mode.icon}
            label="Permissions"
            value={mode.pillLabel}
            caution={mode.caution}
            more
            onClick={() => push({ page: 'permissions' })}
          />
        </Section>
      ) : null}

      {page === 'skills' ? (
        <SkillsPage
          skills={props.skills}
          loading={props.skillsLoading}
          onChoose={(name) => {
            close()
            props.onChooseSkill(name)
          }}
        />
      ) : null}

      {page === 'mcp' ? (
        <McpPage
          servers={servers}
          error={serverError}
          busy={busy}
          onToggle={(server, enabled) => void toggle(server, enabled)}
          onConnect={connect}
          onBrowse={() => push({ page: 'apps', subpath: '', title: 'Apps' })}
        />
      ) : null}

      {top?.page === 'apps' ? (
        <PhoneSheetNavContext.Provider value={nav}>
          <PhoneApps subpath={top.subpath} />
        </PhoneSheetNavContext.Provider>
      ) : null}

      {page === 'permissions' ? (
        <Section label="Permissions" hideLabel>
          {APPROVAL_MODE_OPTIONS.map((option) => (
            <Row
              key={option.value}
              icon={option.icon}
              label={option.title}
              detail={option.description}
              caution={option.caution}
              pressed={option.value === props.approvalMode}
              trailing={
                option.value === props.approvalMode ? (
                  <Check
                    className={cn('size-4 shrink-0', option.caution ? 'text-destructive' : 'text-foreground')}
                    aria-hidden="true"
                  />
                ) : null
              }
              onClick={() => {
                props.onApprovalModeChange(option.value)
                back()
              }}
            />
          ))}
        </Section>
      ) : null}
    </Sheet>
  )
}

function SkillsPage({
  skills,
  loading,
  onChoose,
}: {
  skills: ContextSkill[]
  loading: boolean
  onChoose: (name: string) => void
}) {
  if (loading && skills.length === 0) return <Empty>Loading skills…</Empty>
  if (skills.length === 0) return <Empty>No skills yet. Add them on the Plugins page.</Empty>
  const groups = [
    { label: 'Project', items: skills.filter((skill) => skill.scope === 'project') },
    { label: 'Personal', items: skills.filter((skill) => skill.scope !== 'project') },
  ].filter((group) => group.items.length > 0)
  return groups.map((group) => (
    <Section key={group.label} label={group.label}>
      {group.items.map((skill) => (
        // Just the name, like the Add list: one icon repeated on every row says nothing, and a skill's
        // description wraps to several lines. A tap only puts /skill:<name> in the message, easy to undo.
        <Row key={skill.name} label={skill.name} onClick={() => onChoose(skill.name)} />
      ))}
    </Section>
  ))
}

/** Signing in is the server's one blocker; a server that failed or is starting says so in its dot. */
function needsAttention(server: McpServer) {
  return server.enabled && (server.state === 'needs-auth' || server.state === 'failed')
}

function McpPage({
  servers,
  error,
  busy,
  onToggle,
  onConnect,
  onBrowse,
}: {
  servers: McpServer[] | null
  error: string | null
  busy: string | null
  onToggle: (server: McpServer, enabled: boolean) => void
  onConnect: (server: McpServer) => void
  onBrowse: () => void
}) {
  if (!servers) return <Empty>{error ?? 'Loading servers…'}</Empty>
  const browse = (
    <Section label="Apps">
      <Row icon={Plug} label="Connect Apps…" more onClick={onBrowse} />
    </Section>
  )
  // With none yet, Connect Apps… is the way to add one: it stays under the note.
  if (servers.length === 0)
    return (
      <>
        <Empty>No MCP servers yet.</Empty>
        {browse}
      </>
    )
  const groups = [
    { label: 'Needs Attention', items: servers.filter(needsAttention) },
    { label: 'Personal', items: servers.filter((s) => !needsAttention(s) && s.scope === 'user') },
    { label: 'Project', items: servers.filter((s) => !needsAttention(s) && s.scope === 'project') },
  ].filter((group) => group.items.length > 0)
  return (
    <>
      {error ? <p className="px-sheet pt-2 text-footnote text-destructive">{error}</p> : null}
      {groups.map((group) => (
        <Section key={group.label} label={group.label}>
          {group.items.map((server) => (
            <McpRow
              key={`${server.scope}:${server.name}`}
              server={server}
              busy={busy === server.name}
              onToggle={(enabled) => onToggle(server, enabled)}
              onConnect={() => onConnect(server)}
            />
          ))}
        </Section>
      ))}
      {browse}
    </>
  )
}

/** A server: its name, how it is doing, and its switch. The row itself does nothing on a tap. */
function McpRow({
  server,
  busy,
  onToggle,
  onConnect,
}: {
  server: McpServer
  busy: boolean
  onToggle: (enabled: boolean) => void
  onConnect: () => void
}) {
  const signIn = server.enabled && server.state === 'needs-auth'
  const dot = !server.enabled
    ? null
    : server.state === 'connected'
      ? 'bg-success'
      : server.state === 'needs-auth' || server.state === 'failed'
        ? 'bg-destructive'
        : server.state === 'connecting'
          ? 'bg-muted-foreground'
          : null
  return (
    <li className="group flex min-h-14 items-stretch pl-sheet">
      <Plug className="my-auto mr-3 size-5 shrink-0 text-foreground/60" aria-hidden="true" />
      <div
        data-slot="row-line"
        className="flex min-w-0 flex-1 items-center gap-2 border-b border-border-subtle py-2 mr-sheet group-last:border-b-0"
      >
        <span className="min-w-0 flex-1 truncate text-body">{server.name}</span>
        {dot ? (
          <span data-state={server.state} aria-hidden="true" className={cn('size-2 shrink-0 rounded-full', dot)} />
        ) : null}
        {signIn ? (
          <button
            type="button"
            aria-label={`Connect ${server.name}`}
            onClick={onConnect}
            className="-my-2 rounded-lg px-1.5 py-2 text-subhead text-muted-foreground transition-colors active:bg-foreground/12 active:duration-0"
          >
            Connect
          </button>
        ) : server.state === 'failed' && server.enabled ? (
          <span className="text-subhead text-muted-foreground">Failed</span>
        ) : null}
        <Switch
          aria-label={`${server.enabled ? 'Turn off' : 'Turn on'} ${server.name}`}
          checked={server.enabled}
          disabled={busy}
          onCheckedChange={onToggle}
          className="ml-1"
        />
      </div>
    </li>
  )
}

function Section({ label, hideLabel, children }: { label: string; hideLabel?: boolean; children: ReactNode }) {
  return (
    <section className="pb-2">
      {hideLabel ? null : (
        <h3 className="px-sheet pt-4 pb-1 text-subhead font-normal text-muted-foreground">{label}</h3>
      )}
      <ul aria-label={label}>{children}</ul>
    </section>
  )
}

/**
 * A row: an optional icon, label, then a value and a chevron when it opens a page. The line under it
 * starts at the label (16px in without an icon) and stops before the last row; the press wash covers
 * the whole row (DESIGN.md → Phone).
 */
function Row({
  icon: Icon,
  label,
  detail,
  value,
  more,
  caution,
  pressed,
  trailing,
  disabled,
  onClick,
}: {
  icon?: LucideIcon
  label: string
  detail?: string | null
  value?: string | null
  more?: boolean
  caution?: boolean
  pressed?: boolean
  trailing?: ReactNode
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <li className="group">
      <button
        type="button"
        disabled={disabled}
        aria-pressed={pressed}
        onClick={onClick}
        className={cn(
          'flex min-h-14 w-full items-stretch pl-sheet text-left transition-colors select-none active:bg-foreground/12 active:duration-0',
          disabled && 'opacity-45',
        )}
      >
        {Icon ? (
          <Icon
            className={cn('my-auto mr-3 size-5 shrink-0', caution ? 'text-destructive' : 'text-foreground/60')}
            aria-hidden="true"
          />
        ) : null}
        <span
          data-slot="row-line"
          className="flex min-w-0 flex-1 items-center gap-2 border-b border-border-subtle py-2 mr-sheet group-last:border-b-0"
        >
          <span className="flex min-w-0 flex-1 flex-col">
            <span data-slot="row-label" className={cn('truncate text-body', caution && 'text-destructive')}>
              {label}
            </span>
            {detail ? <span className="text-footnote text-muted-foreground">{detail}</span> : null}
          </span>
          {value ? (
            <span className={cn('shrink-0 text-body', caution ? 'text-destructive' : 'text-muted-foreground')}>
              {value}
            </span>
          ) : null}
          {trailing}
          {more ? <ChevronRight className="size-5 shrink-0 text-muted-foreground" aria-hidden="true" /> : null}
        </span>
      </button>
    </li>
  )
}

function Empty({ children }: { children: ReactNode }) {
  return <p className="px-sheet py-8 text-center text-subhead text-muted-foreground">{children}</p>
}
