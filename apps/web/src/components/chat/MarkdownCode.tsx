import type { CSSProperties } from 'react'
import {
  CodeBlock,
  CodeBlockActions,
  CodeBlockContent,
  CodeBlockCopyButton,
  CodeBlockHeader,
  CodeBlockLine,
  CodeBlockTitle,
} from '@/components/ui/code-block'
import { useHighlightedCode } from '@/hooks/use-highlighted-code'

/** A fenced code block in a reply: language label, copy button, and syntax colors when the language is known. */
export function MarkdownCode({
  code,
  language,
  style,
  tail = false,
}: {
  code: string
  language: string | null
  /** While streaming: the birth time the card fades in from. */
  style?: CSSProperties
  tail?: boolean
}) {
  const lines = useHighlightedCode(code, language ?? 'text')
  const value = code.replace(/\n$/, '')

  return (
    <CodeBlock
      size="sm"
      className="my-4 border-border bg-surface-subtle data-[size=sm]:text-[13px]"
      style={style}
      data-md-tail-block={tail || undefined}
    >
      {/* Fences without a language get no header; the copy button floats on hover instead. */}
      {language ? (
        <CodeBlockHeader className="border-b border-border-subtle pb-2">
          <CodeBlockTitle className="font-mono text-xs font-normal text-muted-foreground">{language}</CodeBlockTitle>
          <CodeBlockActions>
            <CodeBlockCopyButton value={value} />
          </CodeBlockActions>
        </CodeBlockHeader>
      ) : (
        <CodeBlockActions>
          <CodeBlockCopyButton value={value} />
        </CodeBlockActions>
      )}
      <CodeBlockContent className="max-h-[480px]">
        {lines.map((line, index) => (
          <CodeBlockLine key={index}>{line}</CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  )
}
