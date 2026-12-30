import { useContext } from 'react'
import { CircleAlert, Download, RotateCw, XIcon } from 'lucide-react'
import { attachmentUrl } from '@/api/endpoints'
import { Spinner } from '@/components/ui/spinner'
import { canRetryFile, fileDraftDetail } from '@/components/composer/file-drafts'
import { fileKindLabel, formatFileSize } from '@/lib/attachments'
import { FileIcon } from '@/lib/file-icons'
import { openFileInPanel } from '@/lib/open-file'
import { cn } from '@/lib/utils'
import { ChatContext } from '@/state/chat-context'
import { TerminalContext } from '@/state/terminal-context'
import type { Attachment, FileDraft } from '@/types'

/** A file card's frame: the same hairline and fill as an image tile, so files and pictures sit together. */
const card = 'flex min-w-0 items-center gap-2.5 rounded-xl bg-surface-subtle ring-1 ring-ink/8'

/**
 * Files waiting in the composer (docs/plan/file-attachments.md §6): a card per file with its type and size, a
 * spinner and how far it is while it uploads, the reason when it failed, and × to remove it. One that failed on the
 * way uploads again on a tap anywhere on its card.
 */
export function DraftFiles({
  files,
  onRemove,
  onRetry,
}: {
  files: FileDraft[]
  onRemove: (id: string) => void
  onRetry?: (id: string) => void
}) {
  if (files.length === 0) return null
  return (
    <div
      role="group"
      aria-label="Attached files"
      className="-mt-1 mb-2 flex scrollbar-none gap-2.5 overflow-x-auto pt-2 pr-2 pb-0.5"
    >
      {files.map((file) => (
        <div
          key={file.id}
          data-state={file.state}
          title={file.state === 'error' ? (file.error ?? undefined) : file.name}
          className={cn(
            card,
            'relative h-12 w-48 shrink-0 pr-3 pl-2.5',
            file.state === 'error' && 'ring-destructive/50',
          )}
        >
          <span className="grid size-7 shrink-0 place-items-center rounded-lg bg-card ring-1 ring-ink/6">
            {file.state === 'uploading' ? (
              <Spinner className="size-3.5 text-foreground/70" aria-hidden="true" />
            ) : onRetry && canRetryFile(file) ? (
              <RotateCw className="size-4 text-foreground/70" aria-hidden="true" />
            ) : file.state === 'error' ? (
              <CircleAlert className="size-4 text-destructive" aria-hidden="true" />
            ) : (
              <FileIcon name={file.name} />
            )}
          </span>
          <span className="flex min-w-0 flex-col leading-tight">
            <span className="truncate text-[13px] text-foreground">{file.name}</span>
            <span
              role={file.state === 'error' ? 'alert' : file.state === 'uploading' ? 'status' : undefined}
              // Said when it starts and when it waits, not at every percent.
              aria-live={file.state === 'uploading' && file.progress && !file.waiting ? 'off' : undefined}
              className={cn(
                'truncate text-[12px] tabular-nums',
                file.state === 'error' ? 'text-destructive' : 'text-muted-foreground',
              )}
            >
              {fileDraftDetail(file)}
            </span>
          </span>
          {onRetry && canRetryFile(file) ? (
            <button
              type="button"
              aria-label={`Try uploading ${file.name} again`}
              title={file.error ?? undefined}
              onClick={() => onRetry(file.id)}
              className="absolute inset-0 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
          ) : null}
          <button
            type="button"
            aria-label={`Remove ${file.name}`}
            onClick={() => onRemove(file.id)}
            // Same 20px corner button as an image draft, with a 36px hit area.
            className="absolute -top-1.5 -right-1.5 grid size-5 place-items-center rounded-full bg-foreground text-background ring-2 ring-card transition-colors outline-none after:absolute after:-inset-2 hover:bg-foreground/80 focus-visible:ring-ring [&_svg]:size-3"
          >
            <XIcon strokeWidth={2.5} />
          </button>
        </div>
      ))}
    </div>
  )
}

/**
 * Files sent with a message, above the bubble. The name opens the copy in the chat's folder in the Files tab
 * (source view; Q4), and the arrow downloads the file as it was sent.
 */
export function SentFiles({ files, className }: { files: Attachment[]; className?: string }) {
  const chat = useContext(ChatContext)
  const terminals = useContext(TerminalContext)
  if (files.length === 0) return null
  const session = chat?.activeSession ?? null

  function openInFiles(path: string) {
    if (!session) return
    const chatId = session.worktree ? session.id : null
    openFileInPanel(terminals?.current?.id ?? null, { projectId: session.projectId, chatId }, path)
  }

  return (
    <div role="group" aria-label="Attached files" className={cn('flex flex-wrap justify-end gap-2', className)}>
      {files.map((file) => {
        const name = file.name ?? 'file'
        const detail = `${fileKindLabel(name)} · ${formatFileSize(file.size)}`
        const label = (
          <>
            <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-card ring-1 ring-ink/6">
              <FileIcon name={name} />
            </span>
            <span className="flex min-w-0 flex-col text-left leading-tight">
              <span className="truncate text-[13px] text-foreground">{name}</span>
              <span className="truncate text-[12px] text-muted-foreground">{detail}</span>
            </span>
          </>
        )
        return (
          // A border, not the ring: the card sits flush with the transcript's edge, which clips anything outside it.
          <div key={file.id} className={cn(card, 'h-14 w-60 max-w-full border border-ink/8 pr-1.5 pl-2.5 ring-0')}>
            {file.path && session ? (
              <button
                type="button"
                title={`Open ${file.path} in Files`}
                aria-label={`Open ${name} in Files`}
                onClick={() => openInFiles(file.path!)}
                className="flex min-w-0 flex-1 items-center gap-2.5 rounded-lg outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {label}
              </button>
            ) : (
              <span className="flex min-w-0 flex-1 items-center gap-2.5" title={name}>
                {label}
              </span>
            )}
            <a
              href={attachmentUrl(file.id)}
              download={name}
              aria-label={`Download ${name}`}
              title="Download"
              className="grid size-8 shrink-0 place-items-center rounded-lg text-foreground/55 transition-colors outline-none hover:bg-surface-active hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-4"
            >
              <Download />
            </a>
          </div>
        )
      })}
    </div>
  )
}
