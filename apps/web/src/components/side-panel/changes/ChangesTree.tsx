import { useMemo, useState } from 'react'
import { ChevronDown, ChevronRight, Search } from 'lucide-react'
import { buildTree, formatCount, statusTone, type TreeFolder, type TreeNode } from '@/lib/changes'
import { FileIcon } from '@/lib/file-icons'
import { cn } from '@/lib/utils'
import type { ChangedFile } from '@/types'

type ChangesTreeProps = {
  files: ChangedFile[]
  /** The file in view, highlighted. */
  activePath: string | null
  onOpen: (file: ChangedFile) => void
}

const INDENT = 10

/**
 * "Show files": the changed files as a folder tree beside the diffs, filtered by path. Names are
 * coloured by what happened (added green, changed blue, deleted red); clicking one scrolls to it.
 */
export function ChangesTree({ files, activePath, onOpen }: ChangesTreeProps) {
  const [filter, setFilter] = useState('')
  const [closed, setClosed] = useState<Set<string>>(() => new Set())
  const shown = useMemo(() => {
    const query = filter.trim().toLowerCase()
    return query ? files.filter((file) => file.path.toLowerCase().includes(query)) : files
  }, [files, filter])
  const tree = useMemo(() => buildTree(shown), [shown])

  const toggle = (path: string) =>
    setClosed((current) => {
      const next = new Set(current)
      if (next.has(path)) next.delete(path)
      else next.add(path)
      return next
    })

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="shrink-0 p-2">
        <label className="flex h-8 items-center gap-2 rounded-(--radius-input) border border-input bg-card px-2.5 text-[13px] focus-within:border-border-strong">
          <Search className="size-3.5 shrink-0 text-muted-foreground" />
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter files…"
            aria-label="Filter changed files"
            className="min-w-0 flex-1 bg-transparent outline-none placeholder:text-muted-foreground/80"
          />
        </label>
      </div>
      <div role="tree" aria-label="Changed files" className="min-h-0 flex-1 overflow-y-auto pb-3 text-[13px]">
        <FolderRow
          folder={{ ...tree, name: 'Changed files' }}
          depth={0}
          open={!closed.has('')}
          onToggle={() => toggle('')}
        />
        {!closed.has('') ? (
          <Children
            nodes={tree.children}
            depth={1}
            closed={closed}
            onToggle={toggle}
            activePath={activePath}
            onOpen={onOpen}
          />
        ) : null}
        {shown.length === 0 ? <p className="px-4 py-2 text-[12.5px] text-muted-foreground">No files match.</p> : null}
      </div>
    </div>
  )
}

function Children({
  nodes,
  depth,
  closed,
  onToggle,
  activePath,
  onOpen,
}: {
  nodes: TreeNode[]
  depth: number
  closed: Set<string>
  onToggle: (path: string) => void
  activePath: string | null
  onOpen: (file: ChangedFile) => void
}) {
  return nodes.map((node) =>
    node.kind === 'dir' ? (
      <div key={`d:${node.path}`} role="group">
        <FolderRow folder={node} depth={depth} open={!closed.has(node.path)} onToggle={() => onToggle(node.path)} />
        {!closed.has(node.path) ? (
          <Children
            nodes={node.children}
            depth={depth + 1}
            closed={closed}
            onToggle={onToggle}
            activePath={activePath}
            onOpen={onOpen}
          />
        ) : null}
      </div>
    ) : (
      <button
        key={`f:${node.file.path}`}
        type="button"
        role="treeitem"
        aria-selected={node.file.path === activePath}
        title={node.file.path}
        onClick={() => onOpen(node.file)}
        style={{ paddingLeft: 8 + depth * INDENT + 14 }}
        className={cn(
          'flex h-7 w-full items-center gap-1.5 pr-2 text-left transition-colors hover:bg-surface-hover [&_svg]:size-3.5 [&_svg]:shrink-0',
          node.file.path === activePath && 'bg-surface-active hover:bg-surface-active',
        )}
      >
        <FileIcon name={node.name} />
        <span className={cn('min-w-0 flex-1 truncate', statusTone(node.file.status))}>{node.name}</span>
        <span className="shrink-0 text-[11.5px] tabular-nums">
          {node.file.additions ? <span className="text-success">+{formatCount(node.file.additions)}</span> : null}
          {node.file.deletions ? (
            <span className="ml-1 text-destructive">−{formatCount(node.file.deletions)}</span>
          ) : null}
        </span>
      </button>
    ),
  )
}

function FolderRow({
  folder,
  depth,
  open,
  onToggle,
}: {
  folder: TreeFolder
  depth: number
  open: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      role="treeitem"
      aria-expanded={open}
      onClick={onToggle}
      style={{ paddingLeft: 8 + depth * INDENT }}
      className="flex h-7 w-full items-center gap-1 pr-3 text-left text-foreground/85 transition-colors hover:bg-surface-hover"
    >
      {open ? (
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
      ) : (
        <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
      )}
      <span className="min-w-0 flex-1 truncate">{folder.name}</span>
      {/* Something under this folder changed. */}
      <span className="size-1.5 shrink-0 rounded-full bg-accent-blue/70" aria-hidden="true" />
    </button>
  )
}
