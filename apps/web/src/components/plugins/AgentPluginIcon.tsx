import { useState } from 'react'
import { Puzzle } from 'lucide-react'
import { agentPluginIconUrl } from '@/api/endpoints'
import { cn } from '@/lib/utils'

/**
 * Renders a plugin's icon strictly via `<img>` (never inline SVG) with a clean fallback glyph.
 */
export function AgentPluginIcon({ name, hasIcon, className }: { name: string; hasIcon: boolean; className?: string }) {
  const [failedFor, setFailedFor] = useState<string | null>(null)
  const showImage = hasIcon && failedFor !== name

  return (
    <span
      className={cn(
        'flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border border-border-subtle bg-muted text-muted-foreground',
        className,
      )}
    >
      {showImage ? (
        <img
          src={agentPluginIconUrl(name)}
          alt=""
          className="size-full object-contain"
          onError={() => setFailedFor(name)}
        />
      ) : (
        <Puzzle className="size-4" aria-hidden="true" />
      )}
    </span>
  )
}
