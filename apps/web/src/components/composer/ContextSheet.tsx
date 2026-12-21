import { useEffect, useState, type ReactNode } from 'react'
import { Check, ChevronLeft, ChevronRight, Image, Paperclip, Plug, Sparkles, type LucideIcon } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { Sheet } from '@/components/common/Sheet'
import { PhoneCircleButton, PhoneDoneButton } from '@/components/mobile/phone-controls'
import { Switch } from '@/components/ui/switch'
import { cn } from '@/lib/utils'
import type { ApprovalMode, McpServer } from '@/types'
import { APPROVAL_MODE_OPTIONS } from './approval-modes'

/**
 * The phone composer's "+" (DESIGN.md → Phone → Chat). One Add list: Photos, Files (when offered), Skills,
 * MCP Servers and Permissions. Skills, MCP Servers and Permissions open a page of their own inside the same sheet,
 * with Back on the left and Done on the right. There are no modes and no command search: commands
 * and prompts are still typed after "/".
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
  /** Opens Settings → Apps. */
  onBrowseApps: () => void
  loadMcpServers: () => Promise<McpServer[]>
  setMcpServerEnabled: (server: McpServer, enabled: boolean) => Promise<McpServer[]>
  /** A server that needs signing in: Settings → Apps does the sign-in. */
  onConnectMcp: (server: McpServer) => void
  approvalMode: ApprovalMode
  onApprovalModeChange: (mode: ApprovalMode) => void
}

const TITLES: Record<ContextPage, string> = {
  root: 'Context',
  skills: 'Skills',
  mcp: 'MCP Servers',
  permissions: 'Permissions',
}

export function ContextSheet(props: ContextSheetProps) {
  const { open, onOpenChange, initialPage = 'root' } = props
  const [page, setPage] = useState<ContextPage>(initialPage)
  const [pageDirection, setPageDirection] = useState<'forward' | 'back'>('forward')
  const [wasOpen, setWasOpen] = useState(open)
  const [servers, setServers] = useState<McpServer[] | null>(null)
  const [serverError, setServerError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  // Reset only when reopening so the 450ms closing animation keeps showing the current subpage.
  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      setPage(initialPage)
      setPageDirection('forward')
      setServerError(null)
    }
  }

  function goTo(next: ContextPage, direction: 'forward' | 'back') {
    setPageDirection(direction)
    setPage(next)
  }

  const { loadMcpServers } = props
  useEffect(() => {
    if (!open) return
    let cancelled = false
    loadMcpServers()
      .then((list) => {
        if (!cancelled) setServers(list)
      })
      .catch((reason: unknown) => {
        if (!cancelled) setServerError(errorMessage(reason, 'Could not load the MCP servers.'))
      })
    return () => {
      cancelled = true
    }
  }, [open, loadMcpServers])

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

  const mode = APPROVAL_MODE_OPTIONS.find((option) => option.value === props.approvalMode) ?? APPROVAL_MODE_OPTIONS[0]
  const sub = page !== 'root'

  return (
    <Sheet
      open={open}
      onOpenChange={onOpenChange}
      title={TITLES[page]}
      pageKey={page}
      pageDirection={pageDirection}
      leading={
        sub ? (
          <PhoneCircleButton label="Back" onClick={() => goTo('root', 'back')}>
            <ChevronLeft className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
        ) : undefined
      }
      action={sub ? <PhoneDoneButton onClick={close} /> : undefined}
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
            onClick={() => goTo('skills', 'forward')}
          />
          <Row
            icon={Plug}
            label="MCP Servers"
            value={servers ? String(servers.length) : null}
            more
            onClick={() => goTo('mcp', 'forward')}
          />
          <Row
            icon={mode.icon}
            label="Permissions"
            value={mode.pillLabel}
            caution={mode.caution}
            more
            onClick={() => goTo('permissions', 'forward')}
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
          onConnect={(server) => {
            close()
            props.onConnectMcp(server)
          }}
          onBrowse={() => {
            close()
            props.onBrowseApps()
          }}
        />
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
                goTo('root', 'back')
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
  if (servers.length === 0) return <Empty>No MCP servers yet. Add them in Settings → Apps.</Empty>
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
      <Section label="Apps">
        <Row icon={Plug} label="Connect Apps…" more onClick={onBrowse} />
      </Section>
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
