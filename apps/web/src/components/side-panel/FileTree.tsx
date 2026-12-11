import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react'
import type { PanelScope } from '@/api/endpoints'
import { FolderPlus, FilePlusCorner, LoaderCircle, RefreshCw } from 'lucide-react'
import { IconButton } from '@/components/common/IconButton'
import { FileIcon } from '@/lib/file-icons'
import { cn } from '@/lib/utils'
import { useFileTree, type FolderState } from '@/state/file-tree-store'

type Row = {
  path: string
  name: string
  kind: 'dir' | 'file'
  depth: number
  ignored: boolean
  open: boolean
  /** The parent folder's path, `''` at the top. */
  parent: string
}

type Notice = { key: string; depth: number; text: string; loading?: boolean }

/** The visible rows: top-level entries, and the entries of every open folder under an open folder. */
function flatten(folders: Record<string, FolderState> | undefined, expanded: Set<string>) {
  const rows: (Row | Notice)[] = []
  const walk = (path: string, depth: number) => {
    const folder = folders?.[path]
    if (!folder || (folder.loading && !folder.entries.length)) {
      rows.push({ key: `loading:${path}`, depth, text: 'Loading…', loading: true })
      return
    }
    if (folder.error) {
      rows.push({ key: `error:${path}`, depth, text: folder.error })
      return
    }
    if (!folder.entries.length && depth > 0) rows.push({ key: `empty:${path}`, depth, text: 'Empty folder' })
    for (const entry of folder.entries) {
      const child = path ? `${path}/${entry.name}` : entry.name
      const open = entry.kind === 'dir' && expanded.has(child)
      rows.push({ path: child, name: entry.name, kind: entry.kind, depth, ignored: entry.ignored, open, parent: path })
      if (open) walk(child, depth + 1)
    }
    if (folder.truncated) rows.push({ key: `more:${path}`, depth, text: 'More entries are not shown.' })
  }
  walk('', 0)
  return rows
}

const indent = (depth: number) => 8 + depth * 12

type FileTreeProps = {
  panelKey: string
  /** The project folder, or a chat's worktree. */
  scope: PanelScope
  projectName: string
  expanded: string[]
  /** The file the active tab shows, highlighted. */
  activePath: string | null
  onOpenFile: (path: string, newTab: boolean) => void
  onToggleFolder: (path: string) => void
}

/** The project's files on the right of a Files tab, read-only. Folders load as they open. */
export function FileTree({
  panelKey,
  scope,
  projectName,
  expanded,
  activePath,
  onOpenFile,
  onToggleFolder,
}: FileTreeProps) {
  const folders = useFileTree((state) => state.folders[panelKey])
  const load = useFileTree((state) => state.load)
  const refresh = useFileTree((state) => state.refresh)
  const target = useFileTree((state) => state.target)
  const listRef = useRef<HTMLDivElement>(null)
  const expandedSet = useMemo(() => new Set(expanded), [expanded])
  const rows = useMemo(() => flatten(folders, expandedSet), [folders, expandedSet])
  const refreshing = Object.values(folders ?? {}).some((folder) => folder.loading)

  // Load the project folder and every open folder that shows.
  useEffect(() => {
    void load(panelKey, scope, '')
    for (const row of rows) {
      if ('path' in row && row.open && !folders?.[row.path]) void load(panelKey, scope, row.path)
    }
    // The scope is a fresh object each render; its two fields are what matter.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [panelKey, scope.projectId, scope.chatId, rows, folders, load])

  // Bring the open file, or a folder a breadcrumb points at, into view.
  const wanted = target?.key === panelKey ? target.path : activePath
  useEffect(() => {
    if (!wanted) return
    const row = listRef.current?.querySelector<HTMLElement>(`[data-path="${CSS.escape(wanted)}"]`)
    row?.scrollIntoView({ block: 'nearest' })
  }, [wanted, target?.nonce, rows])

  function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    const buttons = [...(listRef.current?.querySelectorAll<HTMLButtonElement>('button[data-path]') ?? [])]
    const at = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (at < 0) return
    const current = buttons[at]!
    const row = rows.find((item) => 'path' in item && item.path === current.dataset.path) as Row | undefined
    const focus = (index: number) => buttons[Math.max(0, Math.min(buttons.length - 1, index))]?.focus()
    if (event.key === 'ArrowDown') focus(at + 1)
    else if (event.key === 'ArrowUp') focus(at - 1)
    else if (event.key === 'Home') focus(0)
    else if (event.key === 'End') focus(buttons.length - 1)
    else if (event.key === 'ArrowRight' && row?.kind === 'dir') {
      if (row.open) focus(at + 1)
      else onToggleFolder(row.path)
    } else if (event.key === 'ArrowLeft' && row) {
      if (row.kind === 'dir' && row.open) onToggleFolder(row.path)
      else if (row.parent) buttons.find((button) => button.dataset.path === row.parent)?.focus()
    } else return
    event.preventDefault()
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-10 shrink-0 items-center gap-0.5 pr-2 pl-3">
        <span className="min-w-0 flex-1 truncate text-[13px] text-muted-foreground" title={projectName}>
          {projectName}
        </span>
        <IconButton label="Refresh Explorer" onClick={() => void refresh(panelKey, scope)} className="[&_svg]:size-3.5">
          {refreshing ? <LoaderCircle className="animate-spin" /> : <RefreshCw />}
        </IconButton>
        <IconButton
          label="New File (editing is off)"
          aria-disabled="true"
          className="cursor-default opacity-45 hover:bg-transparent hover:text-muted-foreground [&_svg]:size-3.5"
        >
          <FilePlusCorner />
        </IconButton>
        <IconButton
          label="New Folder (editing is off)"
          aria-disabled="true"
          className="cursor-default opacity-45 hover:bg-transparent hover:text-muted-foreground [&_svg]:size-3.5"
        >
          <FolderPlus />
        </IconButton>
      </div>
      <div
        ref={listRef}
        role="tree"
        aria-label={`${projectName} files`}
        onKeyDown={onKeyDown}
        className="scrollbar-thin min-h-0 flex-1 overflow-y-auto px-1.5 pb-4"
      >
        {rows.map((row) =>
          'path' in row ? (
            <button
              key={row.path}
              type="button"
              role="treeitem"
              aria-expanded={row.kind === 'dir' ? row.open : undefined}
              aria-selected={row.path === activePath}
              data-path={row.path}
              title={row.path}
              onClick={(event) =>
                row.kind === 'dir' ? onToggleFolder(row.path) : onOpenFile(row.path, event.metaKey || event.ctrlKey)
              }
              style={{ paddingLeft: indent(row.depth) }}
              className={cn(
                'flex h-[26px] w-full min-w-0 items-center gap-2 rounded-md pr-2 text-left text-[13px] outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset',
                row.path === activePath ? 'bg-surface-active' : 'hover:bg-surface-hover',
                row.ignored ? 'text-muted-foreground/75' : 'text-foreground',
              )}
            >
              <FileIcon name={row.name} kind={row.kind} open={row.open} />
              <span className="min-w-0 truncate">{row.name}</span>
            </button>
          ) : (
            <div
              key={row.key}
              style={{ paddingLeft: indent(row.depth) + 24 }}
              className="flex h-[26px] items-center gap-2 pr-2 text-[12px] text-muted-foreground"
            >
              {row.loading ? <LoaderCircle className="size-3 animate-spin" /> : null}
              <span className="min-w-0 truncate">{row.text}</span>
            </div>
          ),
        )}
      </div>
    </div>
  )
}
