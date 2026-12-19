import { useState, type ReactNode } from 'react'
import { ChevronDown } from 'lucide-react'
import { PhoneGroup, PhoneInfoRow, PhoneSwitchRow } from '@/components/mobile/phone-form'
import { cn } from '@/lib/utils'
import type { Connector, ConnectorState } from '@/types'
import { AppIcon } from './AppIcon'
import { stateDot, stateLabel } from './app-detail'

/**
 * The parts of an app's page on a phone (DESIGN.md → Phone → Apps): what it is, then what it brings —
 * MCP servers with their tools, skills, hooks — so connecting it is a choice made knowing what the agent
 * gets. A catalog server and an installed plugin use the same parts.
 */

/** The icon, the name, who publishes it, what it does, and a line counting what it brings. */
export function AppDetailHeader({
  icon,
  name,
  publisher,
  description,
  contents,
}: {
  icon: Connector['icon']
  name: string
  publisher?: string | null
  description?: string | null
  contents?: string | null
}) {
  return (
    <div className="flex flex-col items-center px-6 pt-2 pb-1 text-center">
      <AppIcon icon={icon} size="hero" />
      <h2 className="mt-3 text-title-2 font-semibold">{name}</h2>
      {publisher ? <p className="mt-0.5 text-footnote text-muted-foreground">{publisher}</p> : null}
      {description ? <p className="mt-2 text-subhead text-muted-foreground">{description}</p> : null}
      {contents ? <p className="mt-2 text-footnote text-faint">{contents}</p> : null}
    </div>
  )
}

export type DetailServer = {
  name: string
  /** `null` while nobody has probed it (a plugin page opened outside Apps). */
  state: ConnectorState | null
  error: string | null
  tools: string[]
  /** Its URL, or the command it runs. */
  where?: string | null
}

/**
 * The MCP servers an app brings. Each is a row with its state, and a Tools row under it that opens the tool
 * list in place (`disclosure-controls.md`): a page of names would be a step for little.
 */
export function ServersGroup({ servers, footer }: { servers: DetailServer[]; footer?: ReactNode }) {
  if (servers.length === 0) return null
  return (
    <PhoneGroup title={servers.length === 1 ? 'MCP Server' : `MCP Servers · ${servers.length}`} footer={footer}>
      {servers.map((server) => (
        <ServerRows key={server.name} server={server} />
      ))}
    </PhoneGroup>
  )
}

function ServerRows({ server }: { server: DetailServer }) {
  const [open, setOpen] = useState(false)
  const count = server.tools.length
  return (
    <>
      <PhoneInfoRow
        title={server.name}
        subtitle={server.error ? <span className="text-destructive">{server.error}</span> : server.where}
        value={
          server.state ? (
            <span className="inline-flex items-center gap-2">
              <span aria-hidden="true" className={cn('size-2 rounded-full', stateDot(server.state))} />
              {stateLabel(server.state)}
            </span>
          ) : undefined
        }
      />
      <li className="group">
        <button
          type="button"
          aria-expanded={open}
          disabled={count === 0}
          onClick={() => setOpen(!open)}
          className="flex w-full items-stretch pl-4 text-left transition-colors select-none active:bg-foreground/12 active:duration-0 disabled:active:bg-transparent"
        >
          <span className="mr-4 flex min-h-12 min-w-0 flex-1 items-center gap-3 border-b border-border-subtle py-2.5 group-last:border-b-0">
            <span className="flex-1 text-body">Tools</span>
            <span className="text-body text-muted-foreground tabular-nums">
              {count > 0
                ? count
                : server.state === null
                  ? '—'
                  : server.state === 'connected'
                    ? 'None'
                    : 'After it connects'}
            </span>
            {count > 0 ? (
              <ChevronDown
                aria-hidden="true"
                strokeWidth={1.75}
                className={cn('size-[18px] shrink-0 text-faint transition-transform', open && 'rotate-180')}
              />
            ) : null}
          </span>
        </button>
      </li>
      {open
        ? server.tools.map((tool) => (
            <li key={tool} className="group flex items-stretch pl-8">
              <span className="mr-4 flex min-h-11 min-w-0 flex-1 items-center border-b border-border-subtle py-2 group-last:border-b-0">
                <span className="truncate font-mono text-subhead">{tool}</span>
              </span>
            </li>
          ))
        : null}
    </>
  )
}

export type DetailSkill = { name: string; description: string; enabled?: boolean }

/** How many skills show before "Show All": enough to see what kind they are, short enough to scroll past. */
const SKILLS_SHOWN = 5

/** The skills an app brings, with a switch each when they can be turned off one by one. */
export function SkillsGroup({
  skills,
  busy,
  onToggle,
}: {
  skills: DetailSkill[]
  busy?: boolean
  onToggle?: (name: string, enabled: boolean) => void
}) {
  const [all, setAll] = useState(false)
  if (skills.length === 0) return null
  const shown = all ? skills : skills.slice(0, SKILLS_SHOWN)
  const hidden = skills.length - shown.length
  return (
    <PhoneGroup
      title={`Skills · ${skills.length}`}
      footer="The agent reads a skill when a task calls for it, or when you start a message with /skill:name."
    >
      {shown.map((skill) =>
        onToggle ? (
          <PhoneSwitchRow
            key={skill.name}
            title={skill.name}
            subtitle={skill.description ? <span className="line-clamp-2">{skill.description}</span> : undefined}
            checked={skill.enabled !== false}
            disabled={busy}
            onChange={(checked) => onToggle(skill.name, checked)}
          />
        ) : (
          <PhoneInfoRow
            key={skill.name}
            title={skill.name}
            subtitle={skill.description ? <span className="line-clamp-2">{skill.description}</span> : undefined}
          />
        ),
      )}
      {hidden > 0 || all ? (
        <li>
          <button
            type="button"
            aria-expanded={all}
            onClick={() => setAll(!all)}
            className="flex min-h-12 w-full items-center px-4 py-2.5 text-body text-accent-blue transition-colors select-none active:bg-foreground/12 active:duration-0"
          >
            {all ? 'Show Fewer' : `Show All ${skills.length} Skills`}
          </button>
        </li>
      ) : null}
    </PhoneGroup>
  )
}

export type DetailHook = { event: string; command: string; args: string[] }

/** The commands an app runs on this host when the agent does something. Never hidden: they run as you. */
export function HooksGroup({ hooks }: { hooks: DetailHook[] }) {
  if (hooks.length === 0) return null
  return (
    <PhoneGroup
      title={`Hooks · ${hooks.length}`}
      footer="Hooks run these commands on this host, with your access, at the moments named."
    >
      {hooks.map((hook, index) => (
        <PhoneInfoRow
          key={`${hook.event}-${index}`}
          title={hook.event}
          subtitle={
            <span className="font-mono break-all">
              {hook.command}
              {hook.args.length ? ` ${hook.args.join(' ')}` : ''}
            </span>
          }
        />
      ))}
    </PhoneGroup>
  )
}
