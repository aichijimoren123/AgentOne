import { Suspense, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronRight, LoaderCircle } from 'lucide-react'
import { ErrorBoundary } from '@/components/common/ErrorBoundary'
import { PhoneSheet } from '@/components/mobile/PhoneSheet'
import { useSheetHistory } from '@/hooks/use-sheet-history'
import { findFile, useTurnDiff, useTurnPatch, type TurnPatch, type TurnRef } from '@/hooks/use-turn-diff'
import { formatCount, statusLabel } from '@/lib/changes'
import { FileIcon } from '@/lib/file-icons'
import { lazyNamed } from '@/lib/lazy'
import { cn } from '@/lib/utils'
import type { ChangedFile } from '@/types'

export type { TurnRef } from '@/hooks/use-turn-diff'

// The diff library is heavy; it loads when the sheet first opens, before a file is shown.
const PhoneDiffView = lazyNamed(() => import('./PhoneDiffView'), 'PhoneDiffView')

/** The history entry the sheet pushes: one, since everything happens on its single page. */
const SHEET_STATE = 'changesSheet'
/** How long a file asked for stays at the top while the sheet and its diff settle. */
const SETTLE_MS = 1200

/**
 * A turn's changes on a phone (DESIGN.md → Phone → Changes): a large sheet over the chat instead of the desktop
 * side panel, with one page. Every file the turn wrote is a row that opens its diff in place, under it (a
 * disclosure row, `disclosure-controls.md`); the row sticks to the top while its diff scrolls under it, so it can
 * always be closed. A file tapped on the card opens with only that file open, scrolled to. The system Back closes
 * the sheet.
 */
export function PhoneChangesSheet({
  turn,
  open,
  initialPath,
  onOpenChange,
}: {
  turn: TurnRef
  open: boolean
  /** Opens with this file's diff showing (a file tapped on the card). */
  initialPath?: string | null
  onOpenChange: (open: boolean) => void
}) {
  const { data, error } = useTurnDiff(open ? turn : null)
  const patch = useTurnPatch(open ? turn : null)
  // Open or closed by repository path; files not in here follow the default (open when the turn wrote one file).
  // Kept while the chat is on screen, so reopening the sheet finds the files as they were left.
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  // A file asked for when the sheet opened, until the list has it.
  const [focus, setFocus] = useState<string | null>(null)
  const [scrollTo, setScrollTo] = useState<{ path: string; nonce: number } | null>(null)
  const [wasOpen, setWasOpen] = useState(false)
  const listRef = useRef<HTMLUListElement>(null)

  useSheetHistory(SHEET_STATE, open, (depth) => {
    if (depth === 0) onOpenChange(false)
  })

  if (open !== wasOpen) {
    setWasOpen(open)
    if (open) {
      void PhoneDiffView.preload()
      setFocus(initialPath ?? null)
    }
  }

  if (focus && data) {
    setFocus(null)
    const file = findFile(data, focus)
    if (file) {
      setExpanded((current) => ({ ...current, [file.path]: true }))
      setScrollTo((current) => ({ path: file.path, nonce: (current?.nonce ?? 0) + 1 }))
    }
  }

  const isOpen = (file: ChangedFile) => expanded[file.path] ?? data?.files.length === 1
  const allOpen = Boolean(data && data.files.length > 0 && data.files.every(isOpen))

  // Brings a file's row to the top of the sheet (opened from the card, or closed while stuck). The sheet mounts and
  // the diff lays out over a few frames, so it keeps the row there for a moment, until the person scrolls.
  useEffect(() => {
    if (!scrollTo) return
    const until = performance.now() + SETTLE_MS
    let frame = 0
    const stop = () => cancelAnimationFrame(frame)
    const place = () => {
      const row = rowOf(listRef.current, scrollTo.path)
      const scroller = row ? scrollParent(row) : null
      if (row && scroller) scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top
      if (performance.now() < until) frame = requestAnimationFrame(place)
    }
    frame = requestAnimationFrame(place)
    const options = { capture: true, passive: true } as const
    window.addEventListener('touchstart', stop, options)
    window.addEventListener('wheel', stop, options)
    return () => {
      stop()
      window.removeEventListener('touchstart', stop, options)
      window.removeEventListener('wheel', stop, options)
    }
  }, [scrollTo])

  function toggle(file: ChangedFile) {
    const next = !isOpen(file)
    // Closing a file whose row is stuck over its own diff: keep the row where the eye is, at the top.
    if (!next) {
      const row = rowOf(listRef.current, file.path)
      const scroller = row ? scrollParent(row) : null
      if (row && scroller && row.getBoundingClientRect().top < scroller.getBoundingClientRect().top) {
        setScrollTo((current) => ({ path: file.path, nonce: (current?.nonce ?? 0) + 1 }))
      }
    }
    setExpanded((current) => ({ ...current, [file.path]: next }))
  }

  function setAll(next: boolean) {
    if (!data) return
    setExpanded(Object.fromEntries(data.files.map((file) => [file.path, next])))
  }

  return (
    <PhoneSheet open={open} onOpenChange={onOpenChange} title="Changes" size="large">
      {error && !data ? (
        <Note>{error}</Note>
      ) : !data ? (
        <Note>
          <LoaderCircle className="mx-auto mb-2 size-5 animate-spin" aria-hidden="true" />
          Reading changes…
        </Note>
      ) : data.files.length === 0 ? (
        <Note>The files this turn wrote have no uncommitted changes now (committed or reverted since).</Note>
      ) : (
        <div className="pb-6">
          <div className="flex min-h-11 items-center gap-3 pr-2 pl-4">
            <p className="min-w-0 flex-1 truncate text-subhead text-muted-foreground">
              {data.files.length} {data.files.length === 1 ? 'File' : 'Files'}
              <span aria-hidden="true"> · </span>
              <Counts additions={data.additions} deletions={data.deletions} />
            </p>
            {data.files.length > 1 ? (
              <button
                type="button"
                onClick={() => setAll(!allOpen)}
                className="flex min-h-11 shrink-0 items-center px-2 text-subhead text-accent-blue transition-opacity select-none active:opacity-50 active:duration-0"
              >
                {allOpen ? 'Collapse All' : 'Expand All'}
              </button>
            ) : null}
          </div>
          <ul ref={listRef} aria-label="Changed files" className="border-t border-border-subtle">
            {data.files.map((file) => (
              <FileSection key={file.path} file={file} open={isOpen(file)} onToggle={() => toggle(file)}>
                <FileDiffBody file={file} patch={patch.patch} error={patch.error} />
              </FileSection>
            ))}
          </ul>
          {patch.patch?.truncated ? (
            <p className="px-4 pt-3 text-footnote text-warning">
              Too many changes to show them all; some diffs are left out.
            </p>
          ) : null}
        </div>
      )}
    </PhoneSheet>
  )
}

/**
 * One file: a 56px disclosure row (chevron, icon, Body name, status and folder in Footnote, counts in Subhead)
 * that sticks to the top of the sheet while its diff, below it, scrolls.
 */
function FileSection({
  file,
  open,
  onToggle,
  children,
}: {
  file: ChangedFile
  open: boolean
  onToggle: () => void
  children: ReactNode
}) {
  const name = baseName(file.path)
  const status = statusLabel(file.status)
  const bodyId = `changes-${file.path.replace(/[^\w-]/g, '_')}`
  // The row is opaque (it covers the diff when stuck); the press wash is a layer under its content.
  return (
    <li data-path={file.path} className="border-b border-border-subtle">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={open ? bodyId : undefined}
        aria-label={name}
        title={file.oldPath ? `${file.oldPath} → ${file.path}` : file.path}
        onClick={onToggle}
        className={cn(
          'sticky top-0 z-10 isolate flex min-h-14 w-full items-center gap-3 bg-popover py-2 pr-4 pl-3 text-left select-none',
          'before:pointer-events-none before:absolute before:inset-0 before:-z-10 active:before:bg-foreground/12 active:before:duration-0',
          open && 'border-b border-border-subtle',
        )}
      >
        <ChevronRight
          aria-hidden="true"
          strokeWidth={2}
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform duration-200 ease-(--ease-continuity) motion-reduce:transition-none',
            open && 'rotate-90',
          )}
        />
        <span className="flex shrink-0 [&_svg]:size-5">
          <FileIcon name={name} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-body">{name}</span>
          <span className="truncate text-footnote text-muted-foreground">
            {status ? `${status} · ` : ''}
            {dirName(file.path) || 'Project root'}
          </span>
        </span>
        <span className="shrink-0 text-subhead">
          {file.binary ? (
            <span className="text-muted-foreground">Binary</span>
          ) : (
            <Counts additions={file.additions} deletions={file.deletions} />
          )}
        </span>
      </button>
      {open ? (
        <div id={bodyId} role="region" aria-label={`Diff of ${name}`}>
          {children}
        </div>
      ) : null}
    </li>
  )
}

/** A file's diff once the patch is in; until then, that it is loading (never that it was left out). */
function FileDiffBody({ file, patch, error }: { file: ChangedFile; patch: TurnPatch | null; error: string | null }) {
  if (file.binary) return <Note>A binary file; there is no text diff to show.</Note>
  if (!patch) return error ? <Note>{error}</Note> : <Loading />
  const diff = patch.diffs.get(file.path)
  if (!diff) {
    return (
      <Note>
        {patch.truncated
          ? 'This diff was left out to keep the changes small enough to load.'
          : 'No text changes to show.'}
      </Note>
    )
  }
  return (
    <ErrorBoundary>
      <Suspense fallback={<Loading />}>
        <PhoneDiffView fileDiff={diff} />
      </Suspense>
    </ErrorBoundary>
  )
}

function Loading() {
  return (
    <p className="flex items-center justify-center gap-2 px-6 py-6 text-subhead text-muted-foreground">
      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      Loading diff…
    </p>
  )
}

export function Counts({
  additions,
  deletions,
  className,
}: {
  additions: number
  deletions: number
  className?: string
}) {
  return (
    <span className={cn('tabular-nums', className)}>
      <span className="text-success">+{formatCount(additions)}</span>{' '}
      <span className="text-destructive">−{formatCount(deletions)}</span>
    </span>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <p className="px-6 py-10 text-center text-subhead text-muted-foreground">{children}</p>
}

function rowOf(list: HTMLElement | null, path: string) {
  if (!list) return null
  for (const row of list.querySelectorAll<HTMLElement>('li[data-path]')) if (row.dataset.path === path) return row
  return null
}

/** The sheet's scrolling content around `element`. */
function scrollParent(element: HTMLElement) {
  for (let node = element.parentElement; node; node = node.parentElement) {
    const { overflowY } = getComputedStyle(node)
    if (overflowY === 'auto' || overflowY === 'scroll') return node
  }
  return null
}

function baseName(path: string) {
  return path.split('/').at(-1) ?? path
}

function dirName(path: string) {
  return path.split('/').slice(0, -1).join('/')
}
