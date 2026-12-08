import type { ReactNode } from 'react'

/**
 * The line inside the composer tray, above the white card, in a new chat and in a thread alike: where
 * the chat runs on the left, the latest notice on the right. It keeps its 28px height when it has
 * nothing to show, so the card does not move when a chat starts or a notice comes and goes.
 *
 * The 4px inset puts the first letter of the project (10px into its pill) on the 14px edge where the
 * card's text starts (12px block padding + 2px). A notice that does not fit beside the project wraps
 * to its own line. Project and branch are 15px, the same size as the message.
 */
export function ComposerContext({ children, notice }: { children?: ReactNode; notice: string | null }) {
  return (
    <div
      data-slot="composer-context"
      className="flex min-h-7 flex-wrap items-center justify-between gap-x-3 pb-1.5 pl-1"
    >
      <div className="flex min-w-0 items-center gap-0.5">{children}</div>
      {notice ? (
        <p
          role="alert"
          title={notice}
          className="ml-auto max-w-full min-w-0 truncate pr-1 text-right text-[12px] leading-7 text-destructive"
        >
          {notice}
        </p>
      ) : null}
    </div>
  )
}

/**
 * A thread's project: the switcher's shape and place, without its hover, chevron or popover, since
 * a running chat cannot change projects. Never narrower than its 160px cap; the branch truncates first.
 */
export function ProjectLabel({ name, path }: { name: string; path?: string }) {
  return (
    <span
      title={path}
      className="inline-flex h-7 max-w-40 shrink-0 items-center px-2.5 text-[15px] leading-6 text-muted-foreground"
    >
      <span className="truncate">{name}</span>
    </span>
  )
}
