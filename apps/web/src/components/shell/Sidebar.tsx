import { useState, type FormEvent } from 'react'
import { ChevronDown, ChevronRight, Keyboard, Plus, Search, Settings } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Input } from '@/components/ui/input'
import { Separator } from '@/components/ui/separator'
import { formatRelative, workspaceTag } from '@/lib/format'
import { useDesk } from '@/state/desk'
import type { Session } from '@/types'
import { SURFACES } from './surfaces'
import { Mark } from './Mark'

export function Sidebar() {
  const desk = useDesk()
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [keysOpen, setKeysOpen] = useState(false)
  const [projectOpen, setProjectOpen] = useState(false)
  const query = desk.search.trim().toLowerCase()
  const visible = desk.sessions.filter((session) => {
    if (!query) return true
    const haystack = `${session.title} ${session.projectName} ${session.workspacePath}`.toLowerCase()
    return haystack.includes(query)
  })
  const working = visible.filter((session) => session.status === 'working')
  const settled = visible.filter((session) => session.status === 'settled')

  return (
    <aside className="sidebar" aria-label="Sessions">
      <div className="brand">
        <Mark />
        <div>
          <span className="brand-name">Agent Desk</span>
          <span className="brand-sub">Local</span>
        </div>
      </div>
      <div className="sidebar-tools">
        <div className="search-wrap">
          <Search size={15} />
          <Input
            value={desk.search}
            placeholder="Search sessions"
            aria-label="Search sessions"
            onChange={(event) => desk.setSearch(event.target.value)}
          />
        </div>
        <div className="new-chat-row">
          <Button className="new-chat" type="button" onClick={() => void desk.createSession()}>
            <Plus />
            New chat
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger
              render={<Button variant="outline" size="icon" aria-label="New chat in a project" />}
            >
              <ChevronDown />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {desk.projects.map((project) => (
                <DropdownMenuItem key={project.id} onClick={() => void desk.createSession(project.id)}>
                  {project.name}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setProjectOpen(true)}>New project</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
      <div className="session-scroll">
        {visible.length === 0 ? (
          <p className="empty-note">No sessions match “{desk.search.trim()}”.</p>
        ) : (
          <>
            <SessionSection
              label="Working"
              open={desk.sectionsOpen.working}
              sessions={working}
              now={desk.now}
              selectedId={desk.selectedId}
              onToggle={() => desk.toggleSection('working')}
              onSelect={desk.selectSession}
            />
            <SessionSection
              label="Settled"
              open={desk.sectionsOpen.settled}
              sessions={settled}
              now={desk.now}
              selectedId={desk.selectedId}
              onToggle={() => desk.toggleSection('settled')}
              onSelect={desk.selectSession}
            />
          </>
        )}
      </div>
      <footer className="sidebar-footer">
        <Button variant="ghost" size="icon" aria-label="Settings" onClick={() => setSettingsOpen(true)}>
          <Settings />
        </Button>
        <Button variant="ghost" size="icon" aria-label="Keyboard shortcuts" onClick={() => setKeysOpen(true)}>
          <Keyboard />
        </Button>
        <Button variant="ghost" size="icon" aria-label="This device" onClick={() => desk.openSurface('device')}>
          <MonitorIcon />
        </Button>
        <span className="version">{desk.me?.version ?? '0.1.0'}</span>
      </footer>
      <SettingsDialog open={settingsOpen} onOpenChange={setSettingsOpen} />
      <ShortcutsDialog open={keysOpen} onOpenChange={setKeysOpen} />
      <ProjectDialog open={projectOpen} onOpenChange={setProjectOpen} />
    </aside>
  )
}

function MonitorIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <rect x="3" y="4" width="18" height="12" rx="2" />
      <path d="M8 20h8M12 16v4" />
    </svg>
  )
}

function SessionSection({
  label,
  open,
  sessions,
  now,
  selectedId,
  onToggle,
  onSelect,
}: {
  label: string
  open: boolean
  sessions: Session[]
  now: number
  selectedId: string | null
  onToggle: () => void
  onSelect: (id: string) => void
}) {
  return (
    <section>
      <button className="section" type="button" aria-expanded={open} onClick={onToggle}>
        <ChevronRight size={14} className={open ? 'chev is-open' : 'chev'} />
        {label}
        <span className="count">{sessions.length}</span>
      </button>
      {open ? (
        <ul className="session-list">
          {sessions.map((session) => (
            <li key={session.id}>
              <button
                type="button"
                className={session.id === selectedId ? 'session is-selected' : 'session'}
                aria-current={session.id === selectedId ? 'true' : undefined}
                onClick={() => onSelect(session.id)}
              >
                <span className={session.status === 'working' ? 'dot is-working' : 'dot'} />
                <span>
                  <span className="session-title">{session.title}</span>
                  <span className="session-tag" title={session.workspacePath}>
                    {workspaceTag(session.workspacePath)}
                  </span>
                </span>
                <time dateTime={new Date(session.updatedAt).toISOString()}>
                  {formatRelative(session.updatedAt, now)}
                </time>
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

function SettingsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { me } = useDesk()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>
            This build keeps everything on the machine running the server. Shell calls wait for approval.
          </DialogDescription>
        </DialogHeader>
        <dl className="device-meta">
          <div>
            <dt>Version</dt>
            <dd>{me?.version ?? '0.1.0'}</dd>
          </div>
          <div>
            <dt>SQLite directory</dt>
            <dd>{me?.dataDir ?? 'data/'}</dd>
          </div>
          <div>
            <dt>Paired browser</dt>
            <dd>{me?.device.label ?? 'This browser'}</dd>
          </div>
        </dl>
        <Badge variant="outline">Mock agent</Badge>
      </DialogContent>
    </Dialog>
  )
}

function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Shortcuts</DialogTitle>
          <DialogDescription>These keys open a surface when you are not typing.</DialogDescription>
        </DialogHeader>
        <ul className="shortcut-list">
          {SURFACES.map((surface) => (
            <li key={surface.id}>
              <span>{surface.label}</span>
              <kbd>{surface.shortcut}</kbd>
            </li>
          ))}
        </ul>
        <Separator />
        <p className="gate-status">Escape closes the open surface.</p>
      </DialogContent>
    </Dialog>
  )
}

function ProjectDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { createProject } = useDesk()
  const [name, setName] = useState('')
  const [workspacePath, setWorkspacePath] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function onSubmit(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError(null)
    try {
      await createProject(name, workspacePath)
      setName('')
      setWorkspacePath('')
      onOpenChange(false)
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Could not create the project.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>New project</DialogTitle>
          <DialogDescription>
            A name and a workspace path for the session list. Nothing is created on disk.
          </DialogDescription>
        </DialogHeader>
        <form className="dialog-form" onSubmit={(event) => void onSubmit(event)}>
          <label>
            Name
            <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Widget" />
          </label>
          <label>
            Workspace path
            <Input
              value={workspacePath}
              onChange={(event) => setWorkspacePath(event.target.value)}
              placeholder="~/code/widget"
            />
          </label>
          {error ? <p className="gate-error">{error}</p> : null}
          <DialogFooter>
            <Button type="submit" disabled={busy || !name.trim() || !workspacePath.trim()}>
              Create project
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
