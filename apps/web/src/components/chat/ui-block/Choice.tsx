import { useContext, useRef, useState } from 'react'
import { Check } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { clearMessagePinKeyboard } from '@/components/ui/pin-scroll'
import { Spinner } from '@/components/ui/spinner'
import { choiceText } from '@/lib/ui-block/choice'
import { cn } from '@/lib/utils'
import { ReplyChoiceContext } from './reply-context'

/**
 * Replies the user can send with a tap. Only the latest reply's buttons work, and only while the agent is idle. What
 * was chosen is read from the message that followed, so it is the same after a reload and on another device.
 */
export function Choice({ options, prompt }: { options: string[]; prompt: string }) {
  const reply = useContext(ReplyChoiceContext)
  const [sending, setSending] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  // State lags a frame; two quick taps must not send twice.
  const busy = useRef(false)

  const answer = reply?.answer ?? null
  const chosen = answer === null ? sending : choiceText(answer)
  const open = reply?.open === true && answer === null && sending === null
  const texts = [...new Set(options.map(choiceText))].filter(Boolean)

  async function choose(text: string) {
    if (!reply || !open || busy.current) return
    busy.current = true
    setSending(text)
    setError(null)
    clearMessagePinKeyboard()
    try {
      await reply.send(text)
    } catch (reason) {
      setSending(null)
      setError(errorMessage(reason, 'Could not send your message.'))
    } finally {
      busy.current = false
    }
  }

  return (
    <>
      <div
        role="group"
        aria-label={prompt || 'Choices'}
        className="flex flex-wrap gap-2 max-md:flex-col max-md:items-stretch"
      >
        {texts.map((text) => {
          const selected = text === chosen
          return (
            <button
              key={text}
              type="button"
              disabled={!open}
              aria-pressed={selected}
              onClick={() => void choose(text)}
              className={cn(
                'inline-flex min-h-8 max-w-full items-center justify-center gap-1.5 rounded-lg border border-border-strong bg-card px-3 py-1 text-left text-(length:--ui-text) leading-snug wrap-anywhere transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50 touch:min-h-11',
                open && 'hoverable:hover:bg-surface-hover active:bg-foreground/12 active:duration-0',
                !open && (selected ? 'border-accent-blue bg-accent-blue-subtle' : 'opacity-50'),
              )}
            >
              {selected ? (
                answer === null ? (
                  <Spinner className="size-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <Check className="size-4 shrink-0 text-accent-blue" aria-hidden="true" />
                )
              ) : null}
              {text}
            </button>
          )
        })}
      </div>
      {error ? (
        <p role="alert" className="m-0! text-(length:--ui-label) text-destructive">
          {error}
        </p>
      ) : null}
    </>
  )
}
