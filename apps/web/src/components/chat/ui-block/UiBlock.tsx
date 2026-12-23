import { memo, useState, type CSSProperties } from 'react'
import { AppWindow, CodeXml } from 'lucide-react'
import { useIsCodeFenceIncomplete } from 'streamdown'
import { Button } from '@/components/ui/button'
import { parseUi, type UiParseError } from '@/lib/ui-block/parse'
import { collectIssues, firstVisibleOffset, resolveUi, reuseNodes, type UiResolved } from '@/lib/ui-block/registry'
import { MarkdownCode } from '../MarkdownCode'
import { UiNodes } from './nodes'
import { UiStreamingContext } from './streaming-context'

type Read = { source: string; nodes: UiResolved[]; error: UiParseError | null }

function read(source: string, previous: Read | null): Read {
  // Always as if more could come: a reply that was cut off still shows the components it got to.
  const parsed = parseUi(source, { partial: true })
  const nodes = resolveUi(parsed.nodes)
  const grew = previous !== null && source.startsWith(previous.source)
  return { source, nodes: grew ? reuseNodes(previous.nodes, nodes) : nodes, error: parsed.error }
}

/**
 * A ```ui fence in a reply, as components (docs/plan/intelligent-ui.md). Nothing in it is run. One that cannot
 * be read shows as the code it is, with the reason under it.
 */
export const UiBlock = memo(function UiBlock({
  source,
  style,
  tail = false,
}: {
  source: string
  /** While streaming: the birth time the block fades in from (see rehype-tail-fade). */
  style?: CSSProperties
  tail?: boolean
}) {
  const streaming = useIsCodeFenceIncomplete()
  const [showSource, setShowSource] = useState(false)
  const [last, setLast] = useState<Read>(() => read(source, null))
  let current = last
  if (current.source !== source) {
    current = read(source, last)
    setLast(current)
  }

  const { nodes, error } = current
  const empty = firstVisibleOffset(nodes) === null
  // While it streams or its last characters are being revealed, nothing to show only means not yet.
  if (error || (empty && !streaming && !tail)) {
    const reason = error?.message ?? 'There is nothing in it to show.'
    return <MarkdownCode code={source} language="ui" style={style} tail={tail} footer={`Couldn’t render: ${reason}`} />
  }
  if (empty) return null

  if (showSource) {
    const issues = collectIssues(nodes)
    return (
      <MarkdownCode
        code={source}
        language="ui"
        actions={
          <Button variant="ghost" size="icon-xs" aria-label="Show result" onClick={() => setShowSource(false)}>
            <AppWindow />
          </Button>
        }
        footer={
          issues.length > 0 ? (
            <ul className="m-0 list-none p-0">
              {issues.map((issue, index) => (
                <li key={index}>{issue}</li>
              ))}
            </ul>
          ) : null
        }
      />
    )
  }

  return (
    <div
      data-slot="ui-block"
      className="ui-block group/ui @container relative min-w-0"
      style={style}
      data-md-tail-block={tail || undefined}
    >
      <UiStreamingContext.Provider value={streaming}>
        <UiNodes nodes={nodes} />
      </UiStreamingContext.Provider>
      {/* Desktop only: on touch it would sit on the content for good, and Copy under the reply has the source. */}
      {streaming ? null : (
        <Button
          variant="ghost"
          size="icon-xs"
          aria-label="Show source"
          onClick={() => setShowSource(true)}
          className="absolute end-2 top-2 bg-background opacity-0 ring-1 ring-hairline-popover transition-opacity group-hover/ui:opacity-100 focus-visible:opacity-100 touch:hidden"
        >
          <CodeXml />
        </Button>
      )}
    </div>
  )
})
