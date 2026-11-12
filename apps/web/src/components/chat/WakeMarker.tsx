import { Bell, CalendarClock, SquareTerminal, Webhook, type LucideIcon } from 'lucide-react'
import { Marker, MarkerContent, MarkerIcon } from '@/components/ui/marker'
import type { WakeSource, WakeTag } from '@/types'

const SOURCES: Record<WakeSource, { icon: LucideIcon; label: string }> = {
  manual: { icon: Bell, label: 'Background update' },
  schedule: { icon: CalendarClock, label: 'Reminder' },
  webhook: { icon: Webhook, label: 'Webhook' },
  task: { icon: SquareTerminal, label: 'Background task' },
}

/**
 * A quiet line above what a chat said on its own: nobody typed the question, so the transcript says
 * which event it answers.
 */
export function WakeMarker({ tag }: { tag: WakeTag }) {
  const { icon: Icon, label } = SOURCES[tag.source] ?? SOURCES.manual
  const more = tag.count > 1 ? ` and ${tag.count - 1} more` : ''
  return (
    <Marker role="note" className="text-[12.5px] text-muted-foreground">
      <MarkerIcon className="flex items-center justify-center">
        <Icon className="size-3.5" />
      </MarkerIcon>
      <MarkerContent className="min-w-0 truncate">
        <span className="text-foreground/70">{label}</span>
        <span className="mx-1.5 text-muted-foreground/60">·</span>
        <span title={tag.summary}>
          {tag.summary}
          {more}
        </span>
      </MarkerContent>
    </Marker>
  )
}
