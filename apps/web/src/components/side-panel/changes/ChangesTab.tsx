import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { useColorScheme } from '@/lib/color-scheme'
import type { CodeViewDiffItem, FileDiffMetadata, FileDiffLoadedFiles } from '@pierre/diffs'
import { CodeView, type CodeViewHandle, type CodeViewReactOptions } from '@pierre/diffs/react'
import { ChevronDown, ChevronRight, Ellipsis, Eye, FileWarning, GitBranch, LoaderCircle } from 'lucide-react'
import * as api from '@/api/endpoints'
import type { PanelScope } from '@/api/endpoints'
import { IconButton } from '@/components/common/IconButton'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { useChanges } from '@/hooks/use-changes'
import { useContainerWidth } from '@/hooks/use-container-width'
import { prefersReducedMotion } from '@/hooks/use-reduced-motion'
import { useTurnChanges } from '@/hooks/use-turn-changes'
import { formatCount, itemId, MODE_LABELS, splitPath, statusLabel, statusTone } from '@/lib/changes'
import { copyText } from '@/lib/clipboard'
import { FileIcon } from '@/lib/file-icons'
import { cn } from '@/lib/utils'
import { useChangesPrefs } from '@/state/changes-prefs'
import { useChat } from '@/state/chat-context'
import { useSidePanel, type ChangesView, type PanelTab } from '@/state/side-panel-store'
import type { ChangedFile, ChangeList, Project, TurnChanges } from '@/types'
import { ChangesBar } from './ChangesBar'
import { ChangesTree } from './ChangesTree'

/** Up to this many files open expanded; more start as a list of collapsed rows. */
const EXPAND_UP_TO = 3
const HEADER_HEIGHT = 40
const TREE_WIDTH = 280
/** Below this the tab has no room for the tree beside the diffs, so "Show files" is unavailable. */
const TREE_SIDE_BY_SIDE = 560

type ChangesTabProps = {
  panelKey: string
  project: Project
  /** The project folder, or the worktree of the chat the panel follows (docs/plan/lody-m2.md). */
  scope: PanelScope
  tab: PanelTab
}

/**
 * The Changes tab: one cut of the project's uncommitted changes (or a chat turn's share of them) as a
 * list of files, each opening to its diff, with the changed-files tree on the right. Read-only.
 * See docs/plan/changes.md.
 */
export function ChangesTab({ panelKey, project, scope, tab }: ChangesTabProps) {
  const { activeSession } = useChat()
  const setChangesView = useSidePanel((state) => state.setChangesView)
  const openFile = useSidePanel((state) => state.openFile)
  const prefs = useChangesPrefs()

  // The chat this tab follows. In a chat's own worktree, that chat: every mode reads its folder. Else, for
  // turn mode, the chat it was opened from, or the chat on screen.
  const chatId =
    scope.chatId ??
    tab.changes?.sessionId ??
    (activeSession && activeSession.projectId === project.id ? activeSession.id : null)
  const view: ChangesView = tab.changes ?? { mode: chatId ? 'turn' : 'uncommitted', turnId: 'last' }
  const mode = view.mode === 'turn' && !chatId ? 'uncommitted' : view.mode
  const turns = useTurnChanges(chatId)
  const newestFirst = useMemo(() => [...turns].reverse(), [turns])

  const query = useMemo<api.ChangesQuery>(
    () => ({
      mode,
      sessionId: chatId ?? undefined,
      turnId: view.turnId,
      ignoreWhitespace: prefs.ignoreWhitespace,
    }),
    [mode, chatId, view.turnId, prefs.ignoreWhitespace],
  )
  const { data, error, loading, refresh } = useChanges(project.id, query)
  // A narrow panel (dragged small on a desktop, or the drawer on a phone) keeps the files tree hidden.
  const [tabWidth, tabRef] = useContainerWidth<HTMLDivElement>()
  const treeFits = tabWidth >= TREE_SIDE_BY_SIDE
  const [treeAnimating, setTreeAnimating] = useState(false)
  const treeWasVisible = useRef(prefs.treeVisible)
  useLayoutEffect(() => {
    if (treeWasVisible.current === prefs.treeVisible) return
    treeWasVisible.current = prefs.treeVisible
    if (prefersReducedMotion()) return
    setTreeAnimating(true)
    const timer = window.setTimeout(() => setTreeAnimating(false), 240)
    return () => window.clearTimeout(timer)
  }, [prefs.treeVisible])
  const list = data?.list ?? null
  const files = useMemo(() => (list?.git ? list.files : []), [list])

  // Open or closed, by path, with a version the viewer uses to notice the change; files not in here
  // follow the default for the list's size.
  const [open, setOpen] = useState<Record<string, { open: boolean; version: number }>>({})
  const [activePath, setActivePath] = useState<string | null>(null)
  const [scrollTarget, setScrollTarget] = useState<{ path: string; nonce: number } | null>(null)
  const viewer = useRef<CodeViewHandle<undefined, undefined>>(null)
  const isOpen = useCallback((path: string) => open[path]?.open ?? files.length <= EXPAND_UP_TO, [open, files.length])

  const setFileOpen = useCallback((path: string, next: boolean) => {
    setOpen((current) => ({ ...current, [path]: { open: next, version: (current[path]?.version ?? 0) + 1 } }))
  }, [])

  const items = useMemo<CodeViewDiffItem[]>(() => {
    if (!data) return []
    return files.map((file) => ({
      id: itemId(file.path),
      type: 'diff',
      fileDiff: data.diffs.get(file.path) ?? emptyDiff(file),
      collapsed: !isOpen(file.path),
      version: open[file.path]?.version ?? 0,
    }))
  }, [data, files, isOpen, open])

  const byId = useMemo(() => new Map(files.map((file) => [itemId(file.path), file])), [files])

  /** Opens a file and brings it to the top of the view. */
  const goTo = useCallback(
    (file: ChangedFile) => {
      setActivePath(file.path)
      if (!isOpen(file.path)) setFileOpen(file.path, true)
      setScrollTarget({ path: file.path, nonce: Date.now() })
    },
    [isOpen, setFileOpen],
  )

  // A file asked for from elsewhere (a chat card): go to it once the list has it.
  const [handledFocus, setHandledFocus] = useState<number | null>(null)
  const focus = view.focus
  if (focus && data && handledFocus !== focus.nonce) {
    setHandledFocus(focus.nonce)
    const file = files.find((item) => item.path === focus.path || item.oldPath === focus.path)
    if (file) goTo(file)
  }

  useEffect(() => {
    if (!scrollTarget) return
    // A frame later: the opened item has been laid out by then.
    const frame = requestAnimationFrame(() =>
      viewer.current?.scrollTo({ type: 'item', id: itemId(scrollTarget.path), align: 'start' }),
    )
    return () => cancelAnimationFrame(frame)
  }, [scrollTarget])

  const loadDiffFiles = useCallback(
    async (fileDiff: FileDiffMetadata): Promise<FileDiffLoadedFiles> => {
      const contents = await api.readChangedFile(project.id, mode, fileDiff.name, fileDiff.prevName, chatId)
      if (!contents.newFile) throw new Error('The file is no longer there.')
      if (!contents.oldFile) return { oldFile: null, newFile: contents.newFile }
      return { oldFile: contents.oldFile, newFile: contents.newFile }
    },
    [project.id, mode, chatId],
  )

  // The diff viewer takes its theme as an option, so it follows the OS appearance through this hook.
  const scheme = useColorScheme()
  const options = useMemo<CodeViewReactOptions<undefined, undefined>>(
    () => ({
      theme: { dark: 'pierre-dark', light: 'pierre-light' },
      themeType: scheme,
      diffStyle: prefs.layout,
      overflow: prefs.wordWrap ? 'wrap' : 'scroll',
      parseDiffOptions: { ignoreWhitespace: prefs.ignoreWhitespace },
      hunkSeparators: 'line-info',
      stickyHeaders: true,
      loadDiffFiles,
      layout: { paddingTop: 0, paddingBottom: 32, gap: 0 },
      itemMetrics: { diffHeaderHeight: HEADER_HEIGHT },
      onItemCollapsedChange: (_item, next) => {
        // Find opened a collapsed file to show a match: keep it open here too.
        const file = byId.get(next.id)
        if (file && next.type === 'diff') {
          setOpen((current) => ({
            ...current,
            [file.path]: { open: !next.collapsed, version: next.version ?? (current[file.path]?.version ?? 0) + 1 },
          }))
        }
      },
    }),
    [prefs.layout, prefs.wordWrap, prefs.ignoreWhitespace, loadDiffFiles, byId, scheme],
  )

  const openInFiles = useCallback(
    (file: ChangedFile) => {
      const prefix = list?.git && list.prefix ? `${list.prefix}/` : ''
      if (prefix && !file.path.startsWith(prefix)) return
      openFile(panelKey, file.path.slice(prefix.length), { newTab: true })
    },
    [list, openFile, panelKey],
  )

  const renderHeader = useCallback(
    (item: { id: string }) => {
      const file = byId.get(item.id)
      if (!file) return null
      return (
        <FileHeader
          file={file}
          open={isOpen(file.path)}
          canOpenInFiles={file.status !== 'deleted' && insidePrefix(list, file.path)}
          absolutePath={`${repoRootOf(project.workspacePath, list)}/${file.path}`}
          onToggle={() => {
            setActivePath(file.path)
            setFileOpen(file.path, !isOpen(file.path))
          }}
          onOpenInFiles={() => openInFiles(file)}
        />
      )
    },
    [byId, isOpen, list, project.workspacePath, setFileOpen, openInFiles],
  )

  const allOpen = files.length > 0 && files.every((file) => isOpen(file.path))
  const expandAll = (next: boolean) =>
    setOpen((current) =>
      Object.fromEntries(
        files.map((file) => [file.path, { open: next, version: (current[file.path]?.version ?? 0) + 1 }]),
      ),
    )

  // ⌘R refreshes while focus is in this tab; ⌘F is the viewer's own find.
  function onKeyDown(event: KeyboardEvent) {
    if (!(event.metaKey || event.ctrlKey) || event.altKey || event.shiftKey) return
    if (event.key.toLowerCase() === 'r') {
      event.preventDefault()
      refresh()
    } else if (event.key.toLowerCase() === 'f') {
      event.preventDefault()
      viewer.current?.openSearch()
    }
  }

  const turn = list?.git ? list.turn : undefined

  return (
    <div ref={tabRef} className="flex min-h-0 flex-1 flex-col" onKeyDown={onKeyDown}>
      <ChangesBar
        view={{ ...view, mode, sessionId: chatId ?? undefined }}
        list={list}
        turns={newestFirst}
        hasChat={chatId !== null}
        onView={(next) => setChangesView(panelKey, tab.id, next)}
        onRefresh={refresh}
        onFind={() => viewer.current?.openSearch()}
        onExpandAll={expandAll}
        allExpanded={allOpen}
        treeFits={treeFits}
      />

      <div className="flex min-h-0 flex-1">
        <div className="relative min-w-0 flex-1">
          {error && !data ? (
            <Notice
              icon={<FileWarning />}
              text={error}
              action={
                <Button variant="outline" size="sm" onClick={refresh}>
                  Try again
                </Button>
              }
            />
          ) : !data ? (
            <Notice icon={<LoaderCircle className="animate-spin" />} text="Reading changes…" />
          ) : !list?.git ? (
            <Notice
              icon={<GitBranch />}
              text="This project is not a git repository, so there are no changes to show."
            />
          ) : files.length === 0 ? (
            <EmptyChanges mode={mode} turn={turn} />
          ) : (
            <CodeView
              ref={viewer}
              items={items}
              options={options}
              renderCustomHeader={renderHeader}
              className="h-full"
              style={{ height: '100%', overflow: 'auto' }}
            />
          )}
          {loading && data ? (
            <span className="pointer-events-none absolute top-2 right-3 text-muted-foreground" aria-label="Refreshing">
              <LoaderCircle className="size-3.5 animate-spin" />
            </span>
          ) : null}
          {data?.patchTruncated || (list?.git && list.truncated) ? (
            <p className="absolute inset-x-0 bottom-0 border-t border-border-subtle bg-warning-subtle px-3 py-1.5 text-[12px] text-warning">
              Too many changes to show them all; some files are left out.
            </p>
          ) : null}
        </div>
        <div
          className={cn(
            'shrink-0 overflow-hidden border-l border-border-subtle',
            treeAnimating && 'transition-[width] duration-[220ms] ease-(--ease-continuity)',
            !(prefs.treeVisible && treeFits) && 'border-l-0',
          )}
          style={{ width: prefs.treeVisible && treeFits && list?.git ? TREE_WIDTH : 0 }}
        >
          <div className="h-full" style={{ width: TREE_WIDTH }}>
            {list?.git ? <ChangesTree files={files} activePath={activePath} onOpen={goTo} /> : null}
          </div>
        </div>
      </div>
    </div>
  )
}

function FileHeader({
  file,
  open,
  canOpenInFiles,
  absolutePath,
  onToggle,
  onOpenInFiles,
}: {
  file: ChangedFile
  open: boolean
  canOpenInFiles: boolean
  absolutePath: string
  onToggle: () => void
  onOpenInFiles: () => void
}) {
  const [folder, name] = splitPath(file.path)
  const label = statusLabel(file.status)
  return (
    // The header sticks over the diff, so it stays opaque; hover and press tint a layer under the content.
    // Pressed only while the toggle is held down, so nothing stays lit once the file has opened or closed.
    <div
      className={cn(
        '@container group relative isolate flex w-full items-center gap-1 border-b border-border-subtle bg-background pr-2 pl-1 text-[13px]',
        'before:pointer-events-none before:absolute before:inset-0 before:-z-10 before:transition-colors before:duration-100',
        'hover:before:bg-surface-hover has-[[data-slot=file-toggle]:active]:before:bg-surface-active',
      )}
      style={{ height: HEADER_HEIGHT }}
    >
      <button
        type="button"
        data-slot="file-toggle"
        aria-expanded={open}
        onClick={onToggle}
        title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
        className="flex h-full min-w-0 flex-1 items-center gap-2 rounded-md pl-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-3.5 [&_svg]:shrink-0"
      >
        {open ? <ChevronDown className="text-muted-foreground" /> : <ChevronRight className="text-muted-foreground" />}
        <FileIcon name={name} />
        {/* The folder gives way first (cut from its start), so the file name stays readable. */}
        <span className="flex min-w-0 items-baseline">
          {folder ? (
            <span className="min-w-0 shrink truncate text-muted-foreground [direction:rtl]">
              <bdi>{folder}</bdi>
            </span>
          ) : null}
          <span className="max-w-[70%] shrink-0 truncate text-foreground">{name}</span>
        </span>
        <span className="shrink-0 text-[12px] tabular-nums">
          {file.binary ? (
            <span className="text-muted-foreground">binary</span>
          ) : (
            <>
              <span className="text-success">+{formatCount(file.additions)}</span>{' '}
              <span className="text-destructive">−{formatCount(file.deletions)}</span>
            </>
          )}
        </span>
      </button>
      {/* The status word goes when the panel is too narrow; the name's colour in the tree says it too. */}
      {label ? (
        <span className={cn('hidden shrink-0 px-1 text-[12px] @[30rem]:inline', statusTone(file.status))}>{label}</span>
      ) : null}
      <IconButton label="Open in Files" disabled={!canOpenInFiles} onClick={onOpenInFiles} className="size-7">
        <Eye />
      </IconButton>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <button
              type="button"
              aria-label={`More for ${name}`}
              className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground aria-expanded:bg-surface-hover [&_svg]:size-4"
            />
          }
        >
          <Ellipsis />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={() => void copyText(absolutePath)}>Copy Path</DropdownMenuItem>
          <DropdownMenuItem onClick={() => void copyText(file.path)}>Copy Relative Path</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

function EmptyChanges({ mode, turn }: { mode: ChangesView['mode']; turn: TurnChanges | null | undefined }) {
  if (mode === 'turn') {
    const leftover = turn?.files.filter((file) => file.state !== 'changed') ?? []
    return (
      <Notice
        icon={<GitBranch />}
        text={
          turn
            ? 'The files this turn wrote have no uncommitted changes now (committed or reverted since).'
            : 'No turn in this chat has written files yet.'
        }
        extra={
          leftover.length > 0 ? (
            <ul className="mt-1 max-w-full space-y-0.5 text-left font-mono text-[12px] text-muted-foreground">
              {leftover.map((file) => (
                <li key={file.path} className="truncate">
                  {file.path}{' '}
                  <span className="font-sans">· {file.state === 'outside' ? 'outside project' : 'committed'}</span>
                </li>
              ))}
            </ul>
          ) : null
        }
      />
    )
  }
  return <Notice icon={<GitBranch />} text={`No ${MODE_LABELS[mode].toLowerCase()} changes.`} />
}

function Notice({
  icon,
  text,
  action,
  extra,
}: {
  icon: ReactNode
  text: string
  action?: ReactNode
  extra?: ReactNode
}) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2.5 px-8 text-center text-muted-foreground [&>svg]:size-6 [&>svg]:text-foreground/40">
      {icon}
      <p className="max-w-[44ch] text-[13px]">{text}</p>
      {extra}
      {action}
    </div>
  )
}

/** A stand-in for files the patch has no section for (binary, too large, cut off): header only. */
function emptyDiff(file: ChangedFile): FileDiffMetadata {
  return {
    name: file.path,
    prevName: file.oldPath,
    type:
      file.status === 'added'
        ? 'new'
        : file.status === 'deleted'
          ? 'deleted'
          : file.oldPath
            ? 'rename-changed'
            : 'change',
    hunks: [],
    splitLineCount: 0,
    unifiedLineCount: 0,
    isPartial: true,
    deletionLines: [],
    additionLines: [],
    deletionCharacterCount: 0,
    additionCharacterCount: 0,
  } as unknown as FileDiffMetadata
}

function insidePrefix(list: ChangeList | null, path: string) {
  if (!list?.git || !list.prefix) return true
  return path.startsWith(`${list.prefix}/`)
}

/** The repository's folder: the project folder minus where it sits inside the repository. */
function repoRootOf(workspacePath: string, list: ChangeList | null) {
  const folder = workspacePath.replace(/\/+$/, '')
  if (!list?.git || !list.prefix) return folder
  return folder.endsWith(`/${list.prefix}`) ? folder.slice(0, -list.prefix.length - 1) : folder
}
