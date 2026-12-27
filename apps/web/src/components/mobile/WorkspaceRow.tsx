import { ChevronRight, Folder, Home } from 'lucide-react'
import type { Project } from '@/types'

/** One workspace in a phone list: a folder (a house when it is not a repository), its name, and its chat count. */
export function WorkspaceRow({ project, count, onOpen }: { project: Project; count: number; onOpen: () => void }) {
  const Icon = project.branch !== null ? Folder : Home
  return (
    <li>
      <button
        type="button"
        onClick={onOpen}
        className="flex h-[54px] w-full items-center gap-3 pr-4 pl-5 text-left transition-colors active:bg-foreground/12 active:duration-0"
      >
        <Icon className="size-[22px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
        <span className="min-w-0 flex-1 truncate text-body font-normal text-foreground">{project.name}</span>
        {count > 0 ? <span className="shrink-0 text-subhead text-muted-foreground tabular-nums">{count}</span> : null}
        <ChevronRight className="size-[18px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
      </button>
      <div className="mr-5 ml-[54px] h-px bg-border-subtle" />
    </li>
  )
}
