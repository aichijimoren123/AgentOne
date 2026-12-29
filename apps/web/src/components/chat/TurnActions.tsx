import { useEffect, useRef, useState } from 'react'
import { Check, Copy, GitFork, LoaderCircle } from 'lucide-react'
import { errorMessage } from '@/api/client'
import { IconButton } from '@/components/common/IconButton'
import { copyText } from '@/lib/clipboard'
import { cn } from '@/lib/utils'
import type { Message } from '@/types'
import { SideQuestion } from './SideQuestion'

type TurnActionsProps = {
  /** The reply as Markdown, for Copy. Empty when the turn has no words of its own. */
  text: string
  /** The row a fork is made from; `null` when the turn cannot be forked (not saved yet). */
  forkFrom: string | null
  onFork?: (messageId: string) => Promise<void>
  quote?: Message
  /** The latest turn keeps its actions in view; earlier ones show them on hover or focus (always on touch). */
  pinned: boolean
}

/**
 * Under a finished reply: copy its Markdown, or fork the chat from here (a new chat with the history up to the
 * end of this turn). Icon buttons, quiet until wanted, so a long transcript does not repeat a toolbar per turn.
 */
export function TurnActions({ text, forkFrom, onFork, pinned, quote }: TurnActionsProps) {
  const [copied, setCopied] = useState(false)
  const [forking, setForking] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const timer = useRef<number | undefined>(undefined)

  useEffect(() => () => window.clearTimeout(timer.current), [])

  async function copy() {
    try {
      await copyText(text)
      setError(null)
      setCopied(true)
      window.clearTimeout(timer.current)
      timer.current = window.setTimeout(() => setCopied(false), 1500)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not copy.'))
    }
  }

  async function fork() {
    if (!forkFrom || !onFork || forking) return
    setForking(true)
    setError(null)
    try {
      await onFork(forkFrom)
    } catch (reason) {
      setError(errorMessage(reason, 'Could not fork this chat.'))
    } finally {
      setForking(false)
    }
  }

  const canCopy = text.trim().length > 0
  const canFork = Boolean(forkFrom && onFork)
  if (!canCopy && !canFork) return null

  return (
    <div
      data-slot="turn-actions"
      className={cn(
        '-mt-2.5 -ml-1.5 flex items-center gap-0.5 transition-opacity duration-150',
        !pinned &&
          !error &&
          'hoverable:opacity-0 hoverable:group-hover/turn:opacity-100 hoverable:focus-within:opacity-100',
      )}
    >
      {canCopy ? (
        <IconButton
          className="touch:size-11"
          label={copied ? 'Copied' : 'Copy reply'}
          tooltipSide="bottom"
          onClick={() => void copy()}
        >
          {copied ? <Check className="size-4" /> : <Copy className="size-4" />}
        </IconButton>
      ) : null}
      {canFork ? (
        <IconButton
          label="Fork chat from here"
          className="touch:size-11"
          tooltipSide="bottom"
          disabled={forking}
          aria-busy={forking || undefined}
          onClick={() => void fork()}
        >
          {forking ? <LoaderCircle className="size-4 animate-spin" /> : <GitFork className="size-4" />}
        </IconButton>
      ) : null}
      {quote ? <SideQuestion message={quote} /> : null}
      {error ? (
        <p role="alert" className="ml-1.5 min-w-0 truncate text-xs text-destructive" title={error}>
          {error}
        </p>
      ) : null}
    </div>
  )
}
