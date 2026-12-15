import { Suspense, useEffect, useState, type ReactNode } from 'react'
import { ChevronRight, Copy, Ellipsis, ExternalLink, LoaderCircle } from 'lucide-react'
import type { FileDiffMetadata } from '@pierre/diffs'
import { Counts } from '@/components/chat/PhoneChangesSheet'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { copyText } from '@/lib/clipboard'
import { formatCount } from '@/lib/changes'
import { FileIcon } from '@/lib/file-icons'
import { lazyNamed } from '@/lib/lazy'
import { cn } from '@/lib/utils'
import type { PullRequestFile, PullRequestFiles } from '@/types'
import { patchText } from './pr-look'

const PhoneDiffView = lazyNamed(() => import('@/components/chat/PhoneDiffView'), 'PhoneDiffView')

/** Rows shown at first, and added by each "Show More Files": a large pull request has hundreds. */
const PAGE = 100

/**
 * The pull request's files at the bottom of Overview (DESIGN.md → Phone → Pull request): "N Files" and Expand
 * All, then a disclosure row per file — chevron, icon, name with its folder after it in Muted Stone, counts, and
 * a More menu (Copy Path, View on GitHub). A tap opens the file's diff under the row, which sticks to the top
 * while the diff scrolls. The list comes with the diffs; a long list shows a hundred rows at a time.
 */
export function PullRequestFileList({
  files,
  error,
  count,
  url,
  onCopied,
}: {
  files: PullRequestFiles | null
  error: string | null
  /** From the detail, so the header reads right before the files arrive. */
  count: number
  url: string
  onCopied: (message: string) => void
}) {
  const [expanded, setExpanded] = useState<Record<string, boolean>>({})
  const [shown, setShown] = useState(PAGE)
  const list = files?.files ?? []
  const visible = list.slice(0, shown)
  const allOpen = visible.length > 0 && visible.every((file) => expanded[file.path])
  const total = files ? list.length : count

  useEffect(() => {
    if (files) void PhoneDiffView.preload()
  }, [files])

  return (
    <section aria-label="Files">
      <div className="flex min-h-11 items-center gap-3 pr-2 pl-4">
        <h2 className="min-w-0 flex-1 truncate text-subhead text-muted-foreground">
          {formatCount(total)} {total === 1 ? 'File' : 'Files'}
        </h2>
        {list.length > 1 ? (
          <button
            type="button"
            onClick={() => setExpanded(allOpen ? {} : Object.fromEntries(visible.map((file) => [file.path, true])))}
            className="flex min-h-11 shrink-0 items-center px-2 text-subhead text-accent-blue transition-opacity select-none active:opacity-50 active:duration-0"
          >
            {allOpen ? 'Collapse All' : 'Expand All'}
          </button>
        ) : null}
      </div>
      {!files ? (
        <Note>
          {error ?? (
            <>
              <LoaderCircle className="mx-auto mb-2 size-5 animate-spin" aria-hidden="true" />
              Loading files…
            </>
          )}
        </Note>
      ) : (
        <>
          <ul aria-label="Changed files" className="border-t border-border-subtle">
            {visible.map((file) => (
              <FileRow
                key={file.path}
                file={file}
                url={url}
                open={Boolean(expanded[file.path])}
                onToggle={() => setExpanded((current) => ({ ...current, [file.path]: !current[file.path] }))}
                onCopied={onCopied}
              />
            ))}
          </ul>
          {list.length > shown ? (
            <button
              type="button"
              onClick={() => setShown((value) => value + PAGE)}
              className="flex min-h-12 w-full items-center justify-center text-body text-accent-blue transition-colors select-none active:bg-foreground/12 active:duration-0"
            >
              Show {formatCount(Math.min(PAGE, list.length - shown))} More Files
            </button>
          ) : null}
          {files.truncated ? (
            <p className="px-4 pt-3 text-footnote text-warning">
              Some diffs are left out to keep the page small enough.
            </p>
          ) : null}
        </>
      )}
    </section>
  )
}

function FileRow({
  file,
  url,
  open,
  onToggle,
  onCopied,
}: {
  file: PullRequestFile
  url: string
  open: boolean
  onToggle: () => void
  onCopied: (message: string) => void
}) {
  const [folder, name] = splitName(file.path)
  const bodyId = `pr-file-${file.path.replace(/[^\w-]/g, '_')}`
  return (
    <li data-path={file.path} className="border-b border-border-subtle">
      <div
        className={cn(
          'sticky top-0 z-10 flex min-h-12 items-center bg-background',
          open && 'border-b border-border-subtle',
        )}
      >
        <button
          type="button"
          aria-expanded={open}
          aria-controls={open ? bodyId : undefined}
          aria-label={file.path}
          onClick={onToggle}
          className="flex min-h-12 min-w-0 flex-1 items-center gap-3 py-2 pl-3 text-left transition-colors select-none active:bg-foreground/12 active:duration-0"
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
          <span className="flex min-w-0 flex-1 items-baseline gap-2">
            <span className={cn('max-w-full shrink-0 truncate text-body', file.status === 'deleted' && 'line-through')}>
              {name}
            </span>
            {folder ? <span className="min-w-0 truncate text-footnote text-muted-foreground">{folder}</span> : null}
          </span>
          {file.patch === null && file.additions === 0 && file.deletions === 0 ? (
            <span className="shrink-0 text-subhead text-muted-foreground">Binary</span>
          ) : (
            <Counts additions={file.additions} deletions={file.deletions} className="shrink-0 text-subhead" />
          )}
        </button>
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                aria-label={`More for ${name}`}
                className="flex size-11 shrink-0 items-center justify-center text-muted-foreground transition-colors active:bg-foreground/12 active:duration-0"
              />
            }
          >
            <Ellipsis className="size-5" aria-hidden="true" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-52">
            <DropdownMenuItem
              className="gap-3 [&_svg]:size-[18px] [&_svg]:text-foreground/70"
              onClick={() =>
                void copyText(file.path)
                  .then(() => onCopied('Copied the path.'))
                  .catch(() => {})
              }
            >
              <Copy aria-hidden="true" />
              Copy Path
            </DropdownMenuItem>
            <DropdownMenuItem
              className="gap-3 [&_svg]:size-[18px] [&_svg]:text-foreground/70"
              onClick={() => window.open(`${url}/files`, '_blank', 'noopener,noreferrer')}
            >
              <ExternalLink aria-hidden="true" />
              View on GitHub
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      {open ? (
        <div id={bodyId} role="region" aria-label={`Diff of ${name}`}>
          <FileDiffBody file={file} />
        </div>
      ) : null}
    </li>
  )
}

/** One file's diff: GitHub's hunks given the headers git would write, parsed with the diff library. */
function FileDiffBody({ file }: { file: PullRequestFile }) {
  const [diff, setDiff] = useState<FileDiffMetadata | null | undefined>(undefined)
  useEffect(() => {
    if (!file.patch) return
    let live = true
    void import('@pierre/diffs').then(({ parsePatchFiles }) => {
      if (!live) return
      const parsed = parsePatchFiles(patchText(file))
      setDiff(parsed[0]?.files[0] ?? null)
    })
    return () => {
      live = false
    }
  }, [file])

  if (!file.patch) {
    return (
      <Note>
        {file.additions === 0 && file.deletions === 0
          ? 'No text diff to show (a binary file, or only renamed).'
          : 'This diff is too large to show here.'}
      </Note>
    )
  }
  if (diff === undefined) return <Loading />
  if (diff === null) return <Note>No text changes to show.</Note>
  return (
    <Suspense fallback={<Loading />}>
      <PhoneDiffView fileDiff={diff} />
    </Suspense>
  )
}

function splitName(path: string): [folder: string, name: string] {
  const at = path.lastIndexOf('/')
  return at < 0 ? ['', path] : [path.slice(0, at), path.slice(at + 1)]
}

function Loading() {
  return (
    <p className="flex items-center justify-center gap-2 px-6 py-6 text-subhead text-muted-foreground">
      <LoaderCircle className="size-4 animate-spin" aria-hidden="true" />
      Loading diff…
    </p>
  )
}

function Note({ children }: { children: ReactNode }) {
  return <p className="px-6 py-8 text-center text-subhead text-muted-foreground">{children}</p>
}
