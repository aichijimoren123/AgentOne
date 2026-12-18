import { Puzzle } from 'lucide-react'
import { agentPluginIconUrl } from '@/api/endpoints'
import { squircleStyle } from '@/lib/squircle'
import { cn } from '@/lib/utils'
import type { Connector } from '@/types'
import { appIconUrl } from './app-icons'

/** A 40px tile (64px in detail). The fill stays white in both themes so a dark logo still reads. */
export function AppIcon({ icon, size = 'row' }: { icon: Connector['icon']; size?: 'row' | 'hero' }) {
  const url =
    icon?.kind === 'bundled' ? appIconUrl(icon.key) : icon?.kind === 'plugin' ? agentPluginIconUrl(icon.name) : null
  const tile = size === 'hero' ? 'size-16' : 'size-10'
  const mark = size === 'hero' ? 'size-10' : 'size-7'
  return (
    <span
      style={squircleStyle({ radius: size === 'hero' ? 14 : 10, edge: { token: '--border-subtle' } })}
      className={cn('flex shrink-0 items-center justify-center overflow-hidden bg-white', tile)}
    >
      {url ? (
        <img src={url} alt="" className={cn(mark, 'object-contain')} />
      ) : (
        <Puzzle
          className={size === 'hero' ? 'size-7 text-muted-foreground' : 'size-5 text-muted-foreground'}
          aria-hidden="true"
        />
      )}
    </span>
  )
}
