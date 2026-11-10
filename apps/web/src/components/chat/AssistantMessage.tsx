import { Markdown } from './Markdown'

type AssistantMessageProps = {
  content: string
  streaming: boolean
}

export function AssistantMessage({ content, streaming }: AssistantMessageProps) {
  if (!content.trim()) return streaming ? <TypingIndicator /> : null
  return <Markdown text={content} streaming={streaming} />
}

function TypingIndicator() {
  return (
    <div className="flex h-6 items-center gap-1" role="status" aria-label="Replying">
      {[0, 150, 300].map((delay) => (
        <span
          key={delay}
          className="size-1.5 animate-pulse rounded-full bg-foreground/40"
          style={{ animationDelay: `${delay}ms` }}
        />
      ))}
    </div>
  )
}
