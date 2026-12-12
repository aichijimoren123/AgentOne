import { useState } from 'react'
import { ChevronRight, Ellipsis } from 'lucide-react'
import { findFile, useTurnDiff } from '@/hooks/use-turn-diff'
import { FileIcon } from '@/lib/file-icons'
import { CARD_RADIUS, useSquircle } from '@/lib/squircle'
import type { TurnChanges } from '@/types'
import { Counts, PhoneChangesSheet, type TurnRef } from './PhoneChangesSheet'

/** Files on the card before "N more". */
const SHOWN = 5

/**
 * Under a finished turn that wrote files, on a phone (DESIGN.md → Phone → Changes): "Changes" with the count and
 * the turn's line totals, then a row per file with its own counts, 48px rows in Body. The whole header and every
 * row open the turn's changes in a sheet over the chat (a file opens on its diff); the desktop side panel is
 * not used on a phone. Counts come from git once loaded; until then the rows show names only.
 */
export function PhoneFilesChangedCard({ changes, turn }: { changes: TurnChanges; turn: TurnRef }) {
  const { data } = useTurnDiff(turn)
  const [open, setOpen] = useState(false)
  const [startPath, setStartPath] = useState<string | null>(null)
  const card = useSquircle<HTMLElement>({ radius: CARD_RADIUS, edge: { token: '--border' }, shadow: '--shadow-card' })

  const files = changes.files
  const shown = files.length <= SHOWN + 1 ? files : files.slice(0, SHOWN)
  const hidden = files.length - shown.length

  function review(path: string | null) {
    setStartPath(path)
    setOpen(true)
  }

  return (
    <>
      <section
        ref={card}
        aria-label={`${files.length} ${files.length === 1 ? 'file' : 'files'} changed`}
        className="overflow-hidden rounded-(--radius-card) border border-transparent bg-card"
      >
        <button
          type="button"
          aria-label={`Review ${files.length} changed ${files.length === 1 ? 'file' : 'files'}`}
          onClick={() => review(null)}
          className="flex min-h-12 w-full items-center gap-2 border-b border-border-subtle px-4 text-left transition-colors select-none active:bg-foreground/12 active:duration-0"
        >
          <span className="text-body">
            Changes <span className="text-muted-foreground">{files.length}</span>
          </span>
          {data ? (
            <Counts additions={data.additions} deletions={data.deletions} className="ml-auto text-subhead" />
          ) : null}
          <ChevronRight
            className={data ? 'size-[18px] shrink-0 text-faint' : 'ml-auto size-[18px] shrink-0 text-faint'}
            aria-hidden="true"
            strokeWidth={1.75}
          />
        </button>
        <ul>
          {shown.map((file) => {
            const name = file.path.split('/').at(-1) ?? file.path
            const counted = data ? findFile(data, file.path) : null
            return (
              <li key={file.path} className="group">
                <button
                  type="button"
                  aria-label={name}
                  onClick={() => review(file.path)}
                  className="flex w-full items-stretch pl-4 text-left transition-colors select-none active:bg-foreground/12 active:duration-0"
                >
                  <span className="flex shrink-0 items-center pr-3 [&_svg]:size-5">
                    <FileIcon name={name} />
                  </span>
                  <span className="flex min-h-12 min-w-0 flex-1 items-center gap-3 border-b border-border-subtle pr-4 group-last:border-b-0">
                    <span className="min-w-0 flex-1 truncate text-body">{name}</span>
                    {counted && !counted.binary ? (
                      <Counts
                        additions={counted.additions}
                        deletions={counted.deletions}
                        className="shrink-0 text-subhead"
                      />
                    ) : null}
                  </span>
                </button>
              </li>
            )
          })}
          {hidden > 0 ? (
            <li>
              <button
                type="button"
                onClick={() => review(null)}
                className="flex w-full items-stretch pl-4 text-left transition-colors select-none active:bg-foreground/12 active:duration-0"
              >
                <span className="flex shrink-0 items-center pr-3">
                  <Ellipsis className="size-5 text-muted-foreground" aria-hidden="true" />
                </span>
                <span className="flex min-h-12 flex-1 items-center pr-4 text-body text-muted-foreground">
                  {hidden} more
                </span>
              </button>
            </li>
          ) : null}
        </ul>
      </section>
      <PhoneChangesSheet turn={turn} open={open} initialPath={startPath} onOpenChange={setOpen} />
    </>
  )
}
