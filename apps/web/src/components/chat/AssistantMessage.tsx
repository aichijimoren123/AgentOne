import { Markdown } from './Markdown'

type AssistantMessageProps = {
  content: string
  streaming: boolean
}

/** A reply as Markdown. While it is empty the working row at the end of the transcript says what is happening. */
export function AssistantMessage({ content, streaming }: AssistantMessageProps) {
  if (!content.trim()) return null
  return <Markdown text={content} streaming={streaming} />
}
