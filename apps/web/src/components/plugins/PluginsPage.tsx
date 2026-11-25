import { Blocks } from 'lucide-react'

/**
 * Plugins (pi packages) for the current terminal, shown under the shared chat header.
 * Listing, installing, and removing packages come later (docs/plan/plugins-and-models.md, P3).
 */
export function PluginsPage() {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-[760px] px-4 pt-8 pb-16 sm:px-6 md:pt-14">
        <h1 className="px-2 text-[16px] font-semibold tracking-[-0.01em]">Plugins</h1>
        <p className="mt-1 px-2 text-[13px] text-muted-foreground">
          pi packages that add extensions, skills, and prompts to this terminal.
        </p>
        <div className="mt-5 flex flex-col items-center gap-2 rounded-xl border border-dashed border-border px-6 py-12 text-center">
          <Blocks className="size-5 text-muted-foreground" aria-hidden="true" />
          <p className="text-[13px] font-medium">No plugins yet</p>
          <p className="max-w-[360px] text-[12px] text-muted-foreground">
            Installing and managing plugins from here is coming soon.
          </p>
        </div>
      </div>
    </div>
  )
}
