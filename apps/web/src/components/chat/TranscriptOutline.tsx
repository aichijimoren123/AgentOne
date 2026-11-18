import { memo } from 'react'
import { PreviewCard } from '@base-ui/react/preview-card'
import { HoverCardContent } from '@/components/ui/hover-card'
import { useMessageScroller, useMessageScrollerVisibility } from '@/components/ui/message-scroller'

export type OutlineEntry = {
  /** The user message's `messageId` on its `MessageScrollerItem`. */
  id: string
  /** The user's message as plain text. */
  title: string
  /** Plain-text start of the reply to it, if there is one. */
  excerpt: string
}

/** Past this many turns the rail shows a window of bars around the current one. */
const MAX_BARS = 20

/**
 * Cursor-style transcript outline: a quiet rail of short bars at the left edge of the conversation,
 * one per question, with the turn being read drawn darker. Hovering (or focusing) a bar previews that
 * one exchange — the question and the start of its reply — and clicking it scrolls there.
 *
 * Every bar is a trigger of one shared preview card (Base UI multi-trigger with a payload), so moving
 * along the rail swaps the card's content instead of mounting a card per bar. Only this component
 * subscribes to `useMessageScrollerVisibility`, so scrolling re-renders the rail, not the transcript.
 * `ownerOf` maps every scroll anchor (user messages and wake markers) to the question it belongs to.
 */
export const TranscriptOutline = memo(function TranscriptOutline({
  entries,
  ownerOf,
}: {
  entries: OutlineEntry[]
  ownerOf: Map<string, string>
}) {
  const { scrollToMessage } = useMessageScroller()
  const { currentAnchorId } = useMessageScrollerVisibility()

  if (entries.length < 2) return null

  const currentId = currentAnchorId ? (ownerOf.get(currentAnchorId) ?? null) : null
  const currentIndex = Math.max(
    0,
    entries.findIndex((entry) => entry.id === currentId),
  )
  const start = Math.min(Math.max(0, currentIndex - Math.floor(MAX_BARS / 2)), Math.max(0, entries.length - MAX_BARS))
  const bars = entries.slice(start, start + MAX_BARS)

  const rail = (
    <div className="flex flex-col">
      {bars.map((entry) => (
        <PreviewCard.Trigger
          key={entry.id}
          payload={entry}
          delay={80}
          closeDelay={120}
          render={
            <button
              type="button"
              aria-label={entry.title}
              aria-current={entry.id === currentId ? 'location' : undefined}
              data-current={entry.id === currentId || undefined}
              onClick={() => scrollToMessage(entry.id, { align: 'start', behavior: 'smooth' })}
              className="group/bar flex h-[7px] w-7 items-center px-1 outline-none"
            />
          }
        >
          <span
            aria-hidden="true"
            className="h-[1.5px] w-3 rounded-full bg-muted-foreground/35 transition-[width,background-color] duration-150 group-hover/bar:w-4 group-hover/bar:bg-foreground/70 group-focus-visible/bar:w-4 group-focus-visible/bar:bg-foreground/70 group-data-current/bar:w-4 group-data-current/bar:bg-foreground"
          />
        </PreviewCard.Trigger>
      ))}
    </div>
  )

  return (
    <nav aria-label="Conversation outline" className="absolute top-1/2 left-2 z-10 hidden -translate-y-1/2 lg:block">
      <PreviewCard.Root<OutlineEntry>>
        {({ payload }) => (
          <>
            {rail}
            <HoverCardContent
              side="right"
              align="center"
              sideOffset={4}
              alignOffset={0}
              className="w-[280px] px-2.5 py-2"
            >
              {payload ? (
                <div className="flex flex-col gap-1.5">
                  <p className="line-clamp-3 text-[12.5px] leading-snug font-medium text-foreground">{payload.title}</p>
                  {payload.excerpt ? (
                    <p className="line-clamp-3 text-[12px] leading-snug text-muted-foreground">{payload.excerpt}</p>
                  ) : null}
                </div>
              ) : null}
            </HoverCardContent>
          </>
        )}
      </PreviewCard.Root>
    </nav>
  )
})
