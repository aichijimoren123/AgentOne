import type { ReactNode } from 'react'

/**
 * The context line: where the chat runs on the left, the latest notice on the right. On desktop it sits on the
 * tab behind the composer card's top edge; on phones, inside the card. It keeps its 28px height when it has
 * nothing to show. A notice that does not fit beside the project wraps to its own line. Project and branch
 * are 13px, the compact size, on every screen.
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
      className="inline-flex h-7 max-w-40 shrink-0 items-center px-2.5 text-[13px] text-muted-foreground"
    >
      <span className="truncate">{name}</span>
    </span>
  )
}
