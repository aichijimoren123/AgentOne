import { useLayoutEffect, useRef, useState } from 'react'
import { Blocks, Puzzle, Search, Sparkles } from 'lucide-react'
import { InputGroup, InputGroupAddon, InputGroupInput } from '@/components/ui/input-group'
import { navigate, type PluginTab } from '@/hooks/use-hash-route'
import { playContentEnter, useSlidingIndicator } from '@/hooks/use-sliding-indicator'
import { cn } from '@/lib/utils'
import { useChat } from '@/state/chat-context'
import { useTerminals } from '@/state/terminal-context'
import { AgentPluginsTab } from './AgentPluginsTab'
import { McpTab } from './McpTab'
import { SkillsTab } from './SkillsTab'
import { Empty } from './parts'

const TABS: { id: PluginTab; label: string; icon: typeof Blocks }[] = [
  { id: 'agent', label: 'Plugins', icon: Puzzle },
  { id: 'mcps', label: 'MCPs', icon: Blocks },
  { id: 'skills', label: 'Skills', icon: Sparkles },
]

/**
 * Agent Plugins, MCP servers, and skills on the current terminal, under the shared chat header.
 * Everything lives in this terminal's `~/.agents/plugins` / pi folders and the chosen project's `.pi/`,
 * so the `pi` command line on that machine sees the same thing (docs/plan/agent-plugins.md).
 */
export function PluginsPage({ tab, pluginName }: { tab: PluginTab; pluginName?: string }) {
  const { hub, current } = useTerminals()
  const { projects, newChatProject, activeSession } = useChat()
  const [query, setQuery] = useState('')
  const [projectId, setProjectId] = useState<string | null>(null)
  const tabsRef = useRef<HTMLElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const indicatorRef = useSlidingIndicator({ containerRef: tabsRef, activeKey: tab })
  const prevTab = useRef(tab)
  useLayoutEffect(() => {
    const prev = prevTab.current
    prevTab.current = tab
    if (prev === tab) return
    const prevIndex = TABS.findIndex((item) => item.id === prev)
    const nextIndex = TABS.findIndex((item) => item.id === tab)
    playContentEnter(panelRef.current, nextIndex >= prevIndex ? 1 : -1)
  }, [tab])

  // Project-level config belongs to one folder: default to the one the user works in now.
  const fallback = activeSession?.projectId ?? newChatProject?.id ?? projects[0]?.id ?? null
  const selected = projects.find((project) => project.id === projectId) ?? projects.find((p) => p.id === fallback)

  const offline = hub && current !== null && !current.online

  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[760px] px-4 pt-8 pb-16 sm:px-6 md:pt-14">
        <h1 className="px-2 text-xl font-semibold tracking-[-0.01em] font-stretch-normal">Plugins</h1>
        <p className="mt-1 px-2 text-[13px] text-muted-foreground">
          {hub && current ? <>Only on {current.label}. </> : null}
          Changes here also apply to the <code className="font-mono text-[12px]">pi</code> command line on this machine.
          Connect common apps in{' '}
          <button type="button" className="underline underline-offset-2" onClick={() => navigate('/settings/apps')}>
            Settings → Apps
          </button>
          .
        </p>

        <div className="mt-5 flex flex-col gap-3 px-2 sm:flex-row sm:items-center">
          <nav
            ref={tabsRef}
            role="tablist"
            aria-label="Plugin kinds"
            className="relative flex gap-1 rounded-(--radius-control) bg-muted p-0.5"
          >
            <div
              ref={indicatorRef}
              aria-hidden
              className="pointer-events-none absolute top-0 left-0 z-0 rounded-(--radius-control) bg-card opacity-0 shadow-xs"
            />
            {TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={tab === id}
                onClick={() => {
                  setQuery('')
                  navigate(`/plugins/${id}`)
                }}
                className={cn(
                  'relative z-1 flex h-7 items-center gap-1.5 rounded-(--radius-control) px-3 text-sm transition-colors',
                  tab === id ? 'font-medium' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                <Icon className="size-3.5" aria-hidden="true" />
                {label}
              </button>
            ))}
          </nav>
          <InputGroup className="h-8 sm:max-w-[240px]">
            <InputGroupAddon>
              <Search aria-hidden="true" />
            </InputGroupAddon>
            <InputGroupInput
              aria-label={`Search ${tab === 'agent' ? 'plugins' : tab === 'mcps' ? 'MCP servers' : 'skills'}`}
              placeholder="Search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </InputGroup>
          {tab !== 'agent' && projects.length > 1 ? (
            <label className="flex items-center gap-2 text-[12px] text-muted-foreground sm:ml-auto">
              Project
              <select
                className="h-8 max-w-[180px] rounded-(--radius-input) border border-input bg-transparent px-2.5 text-sm text-foreground"
                value={selected?.id ?? ''}
                onChange={(event) => setProjectId(event.target.value)}
              >
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>
                    {project.name}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
        </div>

        <div className="mt-5 overflow-x-clip">
          <div ref={panelRef}>
            {offline ? (
              <Empty
                title="Terminal offline"
                detail={`${current?.label} is not connected. Its plugins show when it is back.`}
              />
            ) : tab === 'agent' ? (
              <AgentPluginsTab query={query} initialPlugin={pluginName} />
            ) : !selected ? (
              <Empty title="No project yet" detail="Add a project first; project plugins live in its folder." />
            ) : tab === 'mcps' ? (
              <McpTab key={selected.id} project={selected} query={query} />
            ) : (
              <SkillsTab key={selected.id} project={selected} query={query} />
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
