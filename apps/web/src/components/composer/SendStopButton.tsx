import { useLayoutEffect, useRef } from 'react'
import { Square } from 'lucide-react'
import { ArrowUpLarge } from '@/components/common/icons'
import { Button } from '@/components/ui/button'
import { useMediaQuery } from '@/hooks/use-media-query'
import { useReducedMotion } from '@/hooks/use-reduced-motion'
import { cn } from '@/lib/utils'
import { playSendStopMorph, releaseSendStopMorph, type SendStopPhase } from './send-stop-motion'

const PHONE_QUERY = '(max-width: 767px)'

type SendStopButtonProps = {
  /** The agent is working, so the circle means stop. */
  showStop: boolean
  canSend: boolean
  /** Stop was pressed and the turn has not ended yet. */
  stopping: boolean
  onStop: () => void
  sendLabel?: string
  stopLabel?: string
  className?: string
}

/**
 * One circle for the whole turn. Send and stop swap glyphs on this same button, so the hit
 * target and focus never move to a new node. Only the glyphs travel, and only by transform
 * and opacity. The circle itself does not move or change size.
 */
export function SendStopButton({
  showStop,
  canSend,
  stopping,
  onStop,
  className,
  sendLabel = 'Send message',
  stopLabel = 'Stop the agent',
}: SendStopButtonProps) {
  const phase: SendStopPhase = showStop ? 'stop' : 'send'
  const reduced = useReducedMotion()
  const phone = useMediaQuery(PHONE_QUERY)
  const arrowRef = useRef<SVGSVGElement>(null)
  const squareRef = useRef<SVGSVGElement>(null)
  // The glyph the flight last settled on, or started from. The first paint uses the classes below.
  const phaseRef = useRef(phase)
  const animations = useRef<{ arrow: Animation | null; square: Animation | null }>({ arrow: null, square: null })

  useLayoutEffect(() => {
    const arrow = arrowRef.current
    const square = squareRef.current
    if (!arrow || !square) return
    const from = phaseRef.current
    if (from === phase) return
    phaseRef.current = phase
    const played = playSendStopMorph({
      from,
      to: phase,
      reduced,
      phone,
      arrow,
      square,
      current: animations.current,
    })
    animations.current = { arrow: played.arrow, square: played.square }
    // Reversed flights keep the handler from when they started. It releases whichever end they reach.
    if (played.reversed || !played.arrow || !played.square) return
    const arrowFlight = played.arrow
    const squareFlight = played.square
    const release = () => {
      if (animations.current.arrow !== arrowFlight) return
      releaseSendStopMorph(arrow, square, { arrow: arrowFlight, square: squareFlight })
      animations.current = { arrow: null, square: null }
    }
    arrowFlight.onfinish = release
    squareFlight.onfinish = release
    // No cleanup. The next phase has to reverse this flight; cancelling here would jump to the
    // destination classes before that reverse could sample the current frame.
  }, [phase, phone, reduced])

  return (
    <Button
      type={showStop ? 'button' : 'submit'}
      size="icon-xs"
      disabled={showStop ? stopping : !canSend}
      aria-label={showStop ? stopLabel : sendLabel}
      data-slot="composer-action"
      onClick={showStop ? () => void onStop() : undefined}
      className={cn(
        className,
        // Clip the slide to the circle. The travel is 8px, inside the 32px / 24px button.
        'overflow-hidden',
        // Phones: the ink (white in dark mode), and a quarter of it with nothing to send. It grows under a finger, so it does not
        // also drop the button's 1px. Desktop keeps the ink.
        phone &&
          'press-grow bg-send text-send-foreground hover:bg-send active:bg-send/70 active:not-aria-[haspopup]:translate-y-0',
        showStop
          ? 'disabled:opacity-40'
          : phone
            ? 'disabled:bg-send/25 disabled:opacity-100'
            : 'disabled:bg-ink/15 disabled:opacity-100',
      )}
    >
      <span className="grid size-4 shrink-0 place-items-center md:size-3.5" aria-hidden="true">
        <ArrowUpLarge
          ref={arrowRef}
          data-glyph="send"
          strokeWidth={2.25}
          className={cn('col-start-1 row-start-1 size-4 origin-center md:size-3.5', showStop && 'opacity-0')}
        />
        <Square
          ref={squareRef}
          data-glyph="stop"
          strokeWidth={0}
          className={cn(
            'col-start-1 row-start-1 size-3 origin-center fill-current md:size-2.5',
            !showStop && 'opacity-0',
          )}
        />
      </span>
    </Button>
  )
}
