import { useCallback, useEffect, useMemo, useState } from 'react'
import { ChevronRight, TriangleAlert } from 'lucide-react'
import { errorMessage } from '@/api/client'
import * as api from '@/api/endpoints'
import { Markdown } from '@/components/chat/Markdown'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Spinner } from '@/components/ui/spinner'
import { Switch } from '@/components/ui/switch'
import { navigate } from '@/hooks/use-hash-route'
import { useServerEvents } from '@/state/events-context'
import type { Project, Skill, SkillIssue } from '@/types'
import { Empty, GroupTitle, SourceTag } from './parts'

function sourceLabel(skill: Skill) {
  if (skill.origin === 'plugin') return 'Plugin'
  if (skill.origin === 'package') return 'Package'
  return skill.scope === 'project' ? 'Project' : 'User'
}

/** `~/.agents/skills/review` for a path under the home folder, so rows stay short. */
function shortPath(path: string) {
  return path.replace(/^\/(?:Users|home)\/[^/]+/, '~').replace(/\/SKILL\.md$/, '')
}

/**
 * Skills pi loads on this terminal: the user's folders (`~/.pi/agent/skills`, `~/.agents/skills`),
 * the project's, and those installed packages bring. The switch writes the same entry pi's own
 * `/resources` screen writes, so the `pi` command line agrees.
 */
export function SkillsTab({ project, query }: { project: Project; query: string }) {
  const [skills, setSkills] = useState<Skill[] | null>(null)
  const [issues, setIssues] = useState<SkillIssue[]>([])
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState<Skill | null>(null)

  const load = useCallback(() => {
    api
      .listSkills(project.id)
      .then((result) => {
        setSkills(result.skills)
        setIssues(result.issues)
        setError(null)
      })
      .catch((reason: unknown) => setError(errorMessage(reason, 'Could not load the skills.')))
  }, [project.id])

  useEffect(load, [load])
  useServerEvents((event) => {
    if (event.type === 'plugins' || event.type === 'hello') load()
  })

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase()
    if (!skills) return []
    if (!needle) return skills
    return skills.filter((skill) =>
      [skill.name, skill.description, skill.source].some((text) => text.toLowerCase().includes(needle)),
    )
  }, [skills, query])

  async function toggle(skill: Skill, enabled: boolean) {
    setBusy(skill.path)
    setError(null)
    try {
      const result = await api.setSkillEnabled(project.id, skill.path, enabled)
      setSkills(result.skills)
      setIssues(result.issues)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not switch that skill.'))
    } finally {
      setBusy(null)
    }
  }

  const on = shown.filter((skill) => skill.enabled)
  const off = shown.filter((skill) => !skill.enabled)

  return (
    <>
      <p className="mb-3 px-2 text-[12px] text-muted-foreground">
        The agent sees each skill’s name and description and reads the rest when a task needs it. Type{' '}
        <code className="font-mono">/skill:name</code> in a chat to use one directly.
      </p>
      {error ? (
        <p role="alert" className="mb-3 px-2 text-[13px] text-destructive">
          {error}
        </p>
      ) : null}
      {issues.length ? (
        <section className="mb-7">
          <GroupTitle title="Needs attention" count={issues.length} />
          <ul className="flex flex-col gap-1 rounded-xl border border-warning/30 bg-warning-subtle px-3.5 py-2.5 text-[12.5px]">
            {issues.map((issue, index) => (
              <li key={`${issue.path}:${index}`} className="flex gap-2">
                <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning" aria-hidden="true" />
                <span className="min-w-0">
                  {issue.message}
                  {issue.path ? (
                    <span className="block truncate font-mono text-[11.5px] text-muted-foreground">
                      {shortPath(issue.path)}
                    </span>
                  ) : null}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      {skills === null ? (
        <div className="flex items-center gap-2 px-2 py-6 text-[13px] text-muted-foreground">
          <Spinner className="size-3.5" /> Loading skills…
        </div>
      ) : skills.length === 0 ? (
        <Empty
          title="No skills yet"
          detail="Put a folder with a SKILL.md in ~/.pi/agent/skills, ~/.agents/skills, or the project's .agents/skills."
        />
      ) : shown.length === 0 ? (
        <p className="px-2 py-6 text-[13px] text-muted-foreground">Nothing matches “{query}”.</p>
      ) : (
        [
          { title: 'On', list: on },
          { title: 'Off', list: off },
        ].map(({ title, list }) =>
          list.length ? (
            <section key={title} className="mb-7">
              <GroupTitle title={title} count={list.length} />
              <ul className="divide-y divide-border-subtle rounded-xl border border-border bg-card">
                {list.map((skill) => (
                  <li key={skill.path} className="flex items-center gap-3 px-3.5 py-2.5">
                    <button
                      type="button"
                      onClick={() => setOpen(skill)}
                      className="flex min-w-0 flex-1 items-center gap-3 text-left"
                    >
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-2">
                          <span className="truncate text-[13px] font-medium">{skill.name}</span>
                          <SourceTag>{sourceLabel(skill)}</SourceTag>
                          {skill.manualOnly ? <SourceTag>Manual</SourceTag> : null}
                        </span>
                        <span className="mt-0.5 line-clamp-2 text-[12px] text-muted-foreground">
                          {skill.description || 'No description; pi skips skills without one.'}
                        </span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                    </button>
                    <Switch
                      aria-label={`${skill.enabled ? 'Turn off' : 'Turn on'} ${skill.name}`}
                      checked={skill.enabled}
                      disabled={busy === skill.path}
                      onCheckedChange={(enabled) => toggle(skill, enabled)}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ) : null,
        )
      )}

      <SkillDetail project={project} skill={open} onClose={() => setOpen(null)} />
    </>
  )
}

/** The skill's `SKILL.md`, rendered, and where it lives. */
function SkillDetail({ project, skill, onClose }: { project: Project; skill: Skill | null; onClose: () => void }) {
  // What was read, and for which file: a reply for an earlier skill is never shown under another.
  const [read, setRead] = useState<{ path: string; content: string | null; error: string | null } | null>(null)
  const path = skill?.path ?? null

  useEffect(() => {
    if (!path) return
    let cancelled = false
    api
      .readSkillFile(project.id, path)
      .then((result) => {
        if (!cancelled) setRead({ path, content: result.content, error: null })
      })
      .catch((reason: unknown) => {
        if (!cancelled) setRead({ path, content: null, error: errorMessage(reason, 'Could not read that skill.') })
      })
    return () => {
      cancelled = true
    }
  }, [project.id, path])

  const current = read && read.path === path ? read : null
  const content = current?.content ?? null
  const error = current?.error ?? null

  return (
    <Dialog open={skill !== null} onOpenChange={(next) => (next ? null : onClose())}>
      <DialogContent className="max-h-[85dvh] grid-rows-[auto_1fr] sm:max-w-2xl">
        {skill ? (
          <>
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2">
                {skill.name}
                <SourceTag>{sourceLabel(skill)}</SourceTag>
              </DialogTitle>
              <DialogDescription className="font-mono text-[11.5px] break-all">
                {skill.origin === 'package' || skill.origin === 'plugin' ? `${skill.source} · ` : ''}
                {shortPath(skill.path)}
              </DialogDescription>
            </DialogHeader>
            <div className="min-h-0 overflow-y-auto pr-1">
              {error ? (
                <p className="text-[13px] text-destructive">{error}</p>
              ) : content === null ? (
                <Spinner className="size-4" />
              ) : (
                <Markdown text={content.replace(/^---\n[\s\S]*?\n---\n?/, '')} />
              )}
            </div>
            {skill.origin === 'plugin' ? (
              <DialogFooter>
                <Button
                  variant="outline"
                  onClick={() => {
                    onClose()
                    navigate(`/plugins/agent/${encodeURIComponent(skill.source)}`)
                  }}
                >
                  View in plugin ({skill.source})
                </Button>
              </DialogFooter>
            ) : null}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
