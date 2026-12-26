import { createContext, memo, useContext, useMemo, useRef, type ReactNode } from 'react'
import { Block, Streamdown, type BlockProps, type Components } from 'streamdown'
import { useSmoothStream } from '@/hooks/use-smooth-stream'
import { createTailFadePlugin, type TailFadeRegistry } from '@/lib/rehype-tail-fade'
import { MarkdownCode } from './MarkdownCode'
import { UiBlock } from './ui-block/UiBlock'

function textOf(children: ReactNode): string {
  if (typeof children === 'string') return children
  if (Array.isArray(children)) return children.map(textOf).join('')
  return ''
}

/** Passes a tail-fade marker set by `rehypeTailFade` through a custom renderer. */
function tailAttr(props: object, name: string): Record<string, true> {
  return (props as Record<string, unknown>)[name] ? { [name]: true } : {}
}

type TailFadeContextValue = {
  active: boolean
  registry: TailFadeRegistry
}

const TailFadeContext = createContext<TailFadeContextValue | null>(null)

/**
 * Wraps Streamdown's memoized `Block` to attach `rehypeTailFade` only while streaming (or finishing
 * the trailing fade). Finished blocks keep stable props and never re-render while newer blocks
 * grow; once settled, `active` turns false and all trailing spans are stripped cleanly.
 */
const TailBlock = memo(function TailBlock(props: BlockProps) {
  const tail = useContext(TailFadeContext)
  const { rehypePlugins, index } = props
  const plugins = useMemo(() => {
    if (!tail?.active) return rehypePlugins
    const base = rehypePlugins ?? []
    return [...base, createTailFadePlugin(tail.registry, index)]
  }, [tail, rehypePlugins, index])

  return <Block {...props} rehypePlugins={plugins} />
})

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
  table: ({ children, style, ...props }) => (
    <div className="markdown-table" style={style} {...tailAttr(props, 'data-md-tail-block')}>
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
  inlineCode: ({ node: _node, ...props }) => <code {...props} />,
  a: ({ href, children }) => (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  ),
  // Fenced code (Streamdown marks it with data-block); inline code goes to `inlineCode` above.
  // While streaming, the reveal fades the card in when it reaches the block (see rehype-tail-fade).
  code: ({ className, children, style, ...props }) => (
    <MarkdownCode
      code={textOf(children)}
      language={/language-(\S+)/.exec(className ?? '')?.[1] ?? null}
      style={style}
      tail={Boolean((props as Record<string, unknown>)['data-md-tail-block'])}
    />
  ),
}

/** As above, and a ```ui fence renders as components (docs/plan/intelligent-ui.md). */
const richComponents: Components = {
  ...components,
  code: function RichCode({ className, children, style, ...props }) {
    const code = textOf(children)
    const tail = Boolean((props as Record<string, unknown>)['data-md-tail-block'])
    const language = /language-(\S+)/.exec(className ?? '')?.[1] ?? null
    // The newline at the end is Markdown's, not the reply's: with it, a `<` still being written reads as text.
    if (language === 'ui') return <UiBlock source={code.replace(/\n$/, '')} style={style} tail={tail} />
    return <MarkdownCode code={code} language={language} style={style} tail={tail} />
  },
}

const linkSafety = { enabled: false }

type MarkdownProps = {
  text: string
  /** Smoothly reveals incoming tokens with a sliding tail fade while the reply streams. */
  streaming?: boolean
  /**
   * Renders ```ui blocks as components. Only for the agent's own replies: a pull request's description or a
   * skill's documentation is someone else's text, and shows them as code.
   */
  richUi?: boolean
}

export const Markdown = memo(function Markdown({ text, streaming = false, richUi = false }: MarkdownProps) {
  const containerRef = useRef<HTMLDivElement>(null)
  const { visibleText, tailActive, registry } = useSmoothStream(text, streaming, containerRef)
  const tailContext = useMemo(() => ({ active: tailActive, registry }), [tailActive, registry])

  return (
    <div ref={containerRef} className="min-w-0">
      <TailFadeContext.Provider value={tailContext}>
        <Streamdown
          className="markdown"
          data-streaming={streaming || tailActive ? '' : undefined}
          components={richUi ? richComponents : components}
          linkSafety={linkSafety}
          BlockComponent={TailBlock}
          isAnimating={streaming}
        >
          {visibleText}
        </Streamdown>
      </TailFadeContext.Provider>
    </div>
  )
})
