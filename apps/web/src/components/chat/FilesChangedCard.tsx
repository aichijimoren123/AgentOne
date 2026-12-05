import { useState } from 'react'
import { useExpandFlip } from '@/hooks/use-expand-flip'
import { Ellipsis } from 'lucide-react'
import { formatCount } from '@/lib/changes'
import { FileIcon } from '@/lib/file-icons'
import type { TurnChanges, TurnFileChange } from '@/types'

/** Files shown before "Show N more". */
const SHOWN = 4

type FilesChangedCardProps = {
  changes: TurnChanges
  /** Opens the Changes tab on this turn, scrolled to `path` when given. */
  onReview: (path?: string) => void
}

/**
 * Under a finished turn that wrote files: how many, each with its line counts, and Review. Counts
 * are the files' uncommitted changes now, so a file committed since shows none.
 */
export function FilesChangedCard({ changes, onReview }: FilesChangedCardProps) {
  const [all, setAll] = useState(false)
  const listRef = useExpandFlip<HTMLUListElement>(all)
  const files = changes.files
  const shown = all || files.length <= SHOWN + 1 ? files : files.slice(0, SHOWN)
  const hidden = files.length - shown.length

  return (
    <section
      aria-label={`${files.length} ${files.length === 1 ? 'file' : 'files'} changed`}
      className="overflow-hidden rounded-(--radius-card) border border-border bg-card text-[13px] shadow-(--shadow-card)"
    >
      <div className="flex h-9 items-center justify-between pr-1.5 pl-3">
        <span className="text-sm text-foreground/85">
          {files.length} {files.length === 1 ? 'file' : 'files'} changed
        </span>
        <button
          type="button"
          onClick={() => onReview()}
          className="rounded-(--radius-control) px-2.5 py-1 text-[13px] text-foreground/80 transition-colors hover:bg-surface-hover hover:text-foreground"
        >
          Review
        </button>
      </div>
      <ul ref={listRef} className="pb-1.5">
        {shown.map((file) => (
          <li key={file.path}>
            <FileLine file={file} onOpen={() => onReview(file.path)} />
          </li>
        ))}
        {hidden > 0 ? (
          <li>
            <button
              type="button"
              onClick={() => setAll(true)}
              className="flex h-7 w-full items-center gap-2 px-3 text-left text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground"
            >
              <Ellipsis className="size-3.5" />
              Show {hidden} more
            </button>
          </li>
        ) : null}
      </ul>
    </section>
  )
}

function FileLine({ file, onOpen }: { file: TurnFileChange; onOpen: () => void }) {
  const name = file.path.split('/').at(-1) ?? file.path
  const outside = file.state === 'outside'
  return (
    <button
      type="button"
      onClick={onOpen}
      disabled={outside}
      title={outside ? `${file.path} (outside the project, not shown in Changes)` : file.path}
      className="flex h-7 w-full items-center gap-2 px-3 text-left transition-colors enabled:hover:bg-surface-hover disabled:cursor-default [&_svg]:size-3.5 [&_svg]:shrink-0"
    >
      <FileIcon name={name} />
      <span className="min-w-0 flex-1 truncate text-foreground/85">{name}</span>
      <span className="shrink-0 text-[12px] tabular-nums">
        {file.state === 'changed' ? (
          file.binary ? (
            <span className="text-muted-foreground">binary</span>
          ) : (
            <>
              {file.additions ? <span className="text-success">+{formatCount(file.additions)}</span> : null}
              {file.deletions ? <span className="ml-1.5 text-destructive">−{formatCount(file.deletions)}</span> : null}
              {!file.additions && !file.deletions ? <span className="text-muted-foreground">renamed</span> : null}
            </>
          )
        ) : (
          <span className="text-muted-foreground">{outside ? 'outside project' : 'committed'}</span>
        )}
      </span>
    </button>
  )
}
