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
export function MarkdownCode({ code, language }: { code: string; language: string | null }) {
  const lines = useHighlightedCode(code, language ?? 'text')
  const value = code.replace(/\n$/, '')

  return (
    <CodeBlock size="sm" className="my-4 border-black/[0.08] bg-card">
      <CodeBlockHeader>
        <CodeBlockTitle className="font-mono font-normal text-muted-foreground">{language ?? 'text'}</CodeBlockTitle>
        <CodeBlockActions>
          <CodeBlockCopyButton value={value} />
        </CodeBlockActions>
      </CodeBlockHeader>
      <CodeBlockContent className="max-h-[480px]">
        {lines.map((line, index) => (
          <CodeBlockLine key={index}>{line}</CodeBlockLine>
        ))}
      </CodeBlockContent>
    </CodeBlock>
  )
}
