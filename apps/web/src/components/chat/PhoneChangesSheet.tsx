import { Suspense, useState } from 'react'
import { ChevronLeft, ChevronRight, LoaderCircle } from 'lucide-react'
import { PhoneCircleButton } from '@/components/mobile/phone-controls'
import { PhoneSheet } from '@/components/mobile/PhoneSheet'
import { useSheetHistory } from '@/hooks/use-sheet-history'
import { findFile, useTurnDiff, type TurnDiff } from '@/hooks/use-turn-diff'
import { formatCount, statusLabel } from '@/lib/changes'
import { FileIcon } from '@/lib/file-icons'
import { lazyNamed } from '@/lib/lazy'
import { cn } from '@/lib/utils'
import type { ChangedFile } from '@/types'

// The diff library is heavy; it loads when a file is first opened.
const PhoneDiffView = lazyNamed(() => import('./PhoneDiffView'), 'PhoneDiffView')

/** The history entries the sheet pushes: 1 for the file list, 2 for a file's diff. */
const SHEET_STATE = 'changesSheet'

export type TurnRef = { projectId: string; sessionId: string; turnId: string }

/**
 * A turn's changes on a phone (DESIGN.md → Phone → Changes): a large sheet over the chat instead of the desktop
 * side panel. Its first page lists the files with their line counts; a file opens its diff on a page of its own,
 * one column, lines wrapping. The system Back goes from a diff to the list, then closes the sheet.
 */
export function PhoneChangesSheet({
  turn,
  open,
  initialPath,
  onOpenChange,
}: {
  turn: TurnRef
  open: boolean
  /** Opens straight on this file's diff (a file tapped on the card). */
  initialPath?: string | null
  onOpenChange: (open: boolean) => void
}) {
  const { data, error } = useTurnDiff(open ? turn : null, { withPatch: true })
  const [path, setPath] = useState<string | null>(null)
  const [startedOn, setStartedOn] = useState<string | null | undefined>(undefined)

  const sheetHistory = useSheetHistory(SHEET_STATE, open, (depth) => {
    if (depth === 0) close()
    else if (depth === 1) setPath(null)
  })

  // Opened on a file: show its diff, with a page entry so Back goes to the list first.
  if (open && startedOn !== initialPath) {
    setStartedOn(initialPath)
    if (initialPath) {
      setPath(initialPath)
      queueMicrotask(() => sheetHistory.pushPage())
    }
  }

  function close() {
    setPath(null)
    setStartedOn(undefined)
    onOpenChange(false)
  }

  function openFile(file: ChangedFile) {
    sheetHistory.pushPage()
    setPath(file.path)
  }

  const file = path && data ? findFile(data, path) : null
  const title = file
    ? baseName(file.path)
    : data
      ? `${data.files.length} ${data.files.length === 1 ? 'File' : 'Files'} Changed`
      : 'Changes'

  return (
    <PhoneSheet
      open={open}
      onOpenChange={(next) => {
        if (!next) close()
      }}
      title={title}
      size="large"
      leading={
        path ? (
          <PhoneCircleButton label="Back" onClick={() => sheetHistory.back()}>
            <ChevronLeft className="size-5" aria-hidden="true" />
          </PhoneCircleButton>
        ) : undefined
      }
    >
      {error && !data ? (
        <Note>{error}</Note>
      ) : !data ? (
        <Note>
          <LoaderCircle className="mx-auto mb-2 size-5 animate-spin" aria-hidden="true" />
          Reading changes…
        </Note>
      ) : path ? (
        file ? (
          <FilePage file={file} data={data} />
        ) : (
          <Note>This file has no uncommitted changes now.</Note>
        )
      ) : (
        <FileList data={data} onOpen={openFile} />
      )}
    </PhoneSheet>
  )
}

function FileList({ data, onOpen }: { data: TurnDiff; onOpen: (file: ChangedFile) => void }) {
  if (data.files.length === 0) {
    return <Note>The files this turn wrote have no uncommitted changes now (committed or reverted since).</Note>
  }
  return (
    <div className="pb-6">
      <p className="px-4 pb-2 text-subhead text-muted-foreground">
        <Counts additions={data.additions} deletions={data.deletions} /> across {data.files.length}{' '}
        {data.files.length === 1 ? 'file' : 'files'}
      </p>
      <ul aria-label="Changed files">
        {data.files.map((file) => (
          <li key={file.path} className="group">
            <button
              type="button"
              onClick={() => onOpen(file)}
              className="flex w-full items-stretch pl-4 text-left transition-colors select-none active:bg-foreground/12 active:duration-0"
            >
              <span className="flex shrink-0 items-center pr-3 [&_svg]:size-5">
                <FileIcon name={baseName(file.path)} />
              </span>
              <span className="flex min-h-14 min-w-0 flex-1 items-center gap-3 border-b border-border-subtle py-2 pr-4 group-last:border-b-0">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-body">{baseName(file.path)}</span>
                  <span className="truncate text-footnote text-muted-foreground">
                    {statusLabel(file.status) ? `${statusLabel(file.status)} · ` : ''}
                    {dirName(file.path) || 'Project root'}
                  </span>
                </span>
                <span className="shrink-0 text-subhead tabular-nums">
                  {file.binary ? (
                    <span className="text-muted-foreground">Binary</span>
                  ) : (
                    <Counts additions={file.additions} deletions={file.deletions} />
                  )}
                </span>
                <ChevronRight className="size-[18px] shrink-0 text-faint" aria-hidden="true" strokeWidth={1.75} />
              </span>
            </button>
          </li>
        ))}
      </ul>
      {data.patchTruncated ? (
        <p className="px-4 pt-3 text-footnote text-warning">
          Too many changes to show them all; some diffs are left out.
        </p>
      ) : null}
    </div>
  )
}

/** One file: its path and counts, then the diff, full width. */
function FilePage({ file, data }: { file: ChangedFile; data: TurnDiff }) {
  const diff = data.diffs?.get(file.path)
  return (
    <div className="pb-8">
      <div className="px-4 pb-3">
        <p className="font-mono text-footnote break-all text-muted-foreground">{file.path}</p>
        <p className="pt-0.5 text-subhead tabular-nums">
          {statusLabel(file.status) ? (
            <span className="text-muted-foreground">{statusLabel(file.status)} · </span>
          ) : null}
          <Counts additions={file.additions} deletions={file.deletions} />
        </p>
      </div>
      {file.binary ? (
        <Note>A binary file; there is no text diff to show.</Note>
      ) : diff ? (
        <div className="border-t border-border-subtle">
          <Suspense fallback={<Note>Loading the diff…</Note>}>
            <PhoneDiffView fileDiff={diff} />
          </Suspense>
        </div>
      ) : (
        <Note>This diff was left out to keep the changes small enough to load.</Note>
      )}
    </div>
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

function Note({ children }: { children: React.ReactNode }) {
  return <p className="px-6 py-10 text-center text-subhead text-muted-foreground">{children}</p>
}

function baseName(path: string) {
  return path.split('/').at(-1) ?? path
}

function dirName(path: string) {
  return path.split('/').slice(0, -1).join('/')
}
