import { useState, type FormEvent, type KeyboardEvent } from 'react'
import { ArrowUp, Check } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Textarea } from '@/components/ui/textarea'
import { useDesk } from '@/state/desk'
import { MODELS, type ModelId } from '@/types'

export function Composer() {
  const desk = useDesk()
  const [draft, setDraft] = useState('')
  const [error, setError] = useState<string | null>(null)
  const awaiting = desk.pendingTool?.toolPhase !== 'executing' && Boolean(desk.pendingTool)
  const executing = desk.pendingTool?.toolPhase === 'executing'
  const blocked = Boolean(desk.pendingTool) || desk.streaming
  const model = MODELS.find((item) => item.id === desk.model) ?? MODELS[0]
  const pi = desk.selected?.engine === 'pi'
  const note = awaiting
    ? 'Waiting for approval. This is not running yet.'
    : executing
      ? 'Approved call is running. The working directory is not a sandbox.'
      : desk.streaming
        ? pi
          ? 'Pi is writing. Closing the browser does not stop it.'
          : `${model.label} is writing. This is the mock agent, not Pi.`
        : pi
          ? 'Pi mode. bash, write, and edit need a one-time approval.'
          : null

  async function submit() {
    const content = draft.trim()
    if (!content || blocked || !desk.selected) return
    setDraft('')
    setError(null)
    try {
      await desk.send(content)
    } catch (reason) {
      setDraft(content)
      setError(reason instanceof Error ? reason.message : 'Could not send.')
    }
  }

  function onKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
      event.preventDefault()
      void submit()
    }
  }

  return (
    <div className="composer-wrap">
      {note ? <p className="composer-note">{note}</p> : null}
      {error ? <p className="composer-note gate-error">{error}</p> : null}
      <form
        className="composer"
        onSubmit={(event: FormEvent) => {
          event.preventDefault()
          void submit()
        }}
      >
        <Textarea
          ref={desk.composerRef}
          rows={1}
          value={draft}
          disabled={!desk.selected}
          placeholder="Ask anything. @ files, $ skills, / commands."
          aria-label="Message"
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className="composer-bar">
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button type="button" variant="ghost" size="sm" className="model-chip" />}>
              {model.label}
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start">
              {MODELS.map((item) => (
                <DropdownMenuItem key={item.id} onClick={() => desk.setModel(item.id as ModelId)}>
                  {item.id === desk.model ? <Check /> : <span className="size-4" />}
                  {item.label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
          {blocked ? (
            <Button type="button" variant="outline" size="sm" onClick={() => void desk.abort()}>
              Stop
            </Button>
          ) : null}
          <Button type="submit" size="icon" className="send-btn" disabled={!draft.trim() || blocked || !desk.selected} aria-label="Send">
            <ArrowUp />
          </Button>
        </div>
      </form>
    </div>
  )
}
