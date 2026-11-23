import { memo, type ReactNode } from 'react'
import { Streamdown, type Components } from 'streamdown'
import 'streamdown/styles.css'
import { MarkdownCode } from './MarkdownCode'

function textOf(children: ReactNode): string {
  if (typeof children === 'string') return children
  if (Array.isArray(children)) return children.map(textOf).join('')
  return ''
}

/**
 * Streamdown parses replies block by block (finished blocks are not parsed again) and closes unfinished
 * Markdown while it streams. Its own renderers bring Tailwind styling and controls; plain tags here keep
 * the `.markdown` styles in index.css in charge of how replies look.
 */
const components: Components = {
  p: 'p',
  h1: 'h1',
  h2: 'h2',
  h3: 'h3',
  h4: 'h4',
  h5: 'h5',
  h6: 'h6',
  ul: 'ul',
  ol: 'ol',
  li: 'li',
  hr: 'hr',
  strong: 'strong',
  blockquote: 'blockquote',
  // The frame stays crisp; only the inner scroller fades at the edge that has more columns.
  table: ({ children }) => (
    <div className="markdown-table">
      <div className="scroll-fade-x scrollbar-thin overflow-x-auto">
        <table>{children}</table>
      </div>
    </div>
  ),
  thead: 'thead',
  tbody: 'tbody',
  tr: 'tr',
  th: 'th',
  td: 'td',
  img: 'img',
  sup: 'sup',
  sub: 'sub',
  section: 'section',
  inlineCode: ({ children }) => <code>{children}</code>,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  // Fenced code (Streamdown marks it with data-block); inline code goes to `inlineCode` above.
  code: ({ className, children }) => (
    <MarkdownCode code={textOf(children)} language={/language-(\S+)/.exec(className ?? '')?.[1] ?? null} />
  ),
}

const linkSafety = { enabled: false }
const animated = { animation: 'fadeIn', duration: 180 } as const

type MarkdownProps = {
  text: string
  /** Fades new words in and shows a blinking caret after the last block while tokens arrive. */
  streaming?: boolean
}

export const Markdown = memo(function Markdown({ text, streaming = false }: MarkdownProps) {
  return (
    <Streamdown
      className="markdown"
      data-streaming={streaming || undefined}
      components={components}
      linkSafety={linkSafety}
      animated={animated}
      isAnimating={streaming}
    >
      {text}
    </Streamdown>
  )
})
