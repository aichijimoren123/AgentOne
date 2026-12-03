import { Blocks } from 'lucide-react'

/** Pieces the Plugins tabs share. */

export function Empty({ title, detail }: { title: string; detail: string }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center">
      <Blocks className="size-5 text-muted-foreground" aria-hidden="true" />
      <p className="text-[13px] font-medium">{title}</p>
      <p className="max-w-[380px] text-[12px] text-muted-foreground">{detail}</p>
    </div>
  )
}

/** A small label: where a server or skill comes from. */
export function SourceTag({ children }: { children: string }) {
  return (
    <span className="shrink-0 rounded border border-border px-1.5 py-px text-[10.5px] font-medium tracking-wide text-muted-foreground uppercase">
      {children}
    </span>
  )
}

/** A heading above a group of rows, with how many it holds. */
export function GroupTitle({ title, count }: { title: string; count: number }) {
  return (
    <h2 className="mb-2 flex items-center gap-1.5 px-2 text-[11.5px] font-medium tracking-[0.01em] text-muted-foreground">
      {title}
      <span className="text-muted-foreground/70">{count}</span>
    </h2>
  )
}
