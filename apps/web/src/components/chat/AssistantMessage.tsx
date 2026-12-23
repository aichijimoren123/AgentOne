import { useState } from 'react'
import { AlertCircle, ChevronRight } from 'lucide-react'
import { Markdown } from './Markdown'

type AssistantMessageProps = {
  content: string
  streaming: boolean
}

const ERROR_PREFIXES = ['**The model returned an error.**', '**The agent could not run.**'] as const

type ParsedReply = {
  prose: string
  errorTitle: string
  summary: string
  rawDetails: string | null
}

/**
 * Splits an assistant message when the server appended an error footer (or when the whole turn
 * failed with a JSON provider error), so raw API JSON never floods the reading column.
 */
function parseErrorReply(content: string): ParsedReply | null {
  for (const prefix of ERROR_PREFIXES) {
    const index = content.lastIndexOf(prefix)
    if (index === -1) continue

    const prose = content.slice(0, index).trim()
    const errorTitle = prefix.replace(/^\*\*|\*\*$/g, '').replace(/\.$/, '')
    const detailText = content.slice(index + prefix.length).trim()
    const { summary, rawDetails } = summarizeErrorDetail(detailText)
    return { prose, errorTitle, summary, rawDetails }
  }
  return null
}

function summarizeErrorDetail(detail: string): { summary: string; rawDetails: string | null } {
  if (!detail) return { summary: 'No additional details were reported.', rawDetails: null }

  const braceStart = detail.indexOf('{')
  const braceEnd = detail.lastIndexOf('}')
  if (braceStart !== -1 && braceEnd > braceStart) {
    const lead = detail.slice(0, braceStart).replace(/:\s*$/, '').trim()
    const jsonCandidate = detail.slice(braceStart, braceEnd + 1)
    try {
      const parsed = JSON.parse(jsonCandidate) as Record<string, unknown>
      const nested =
        parsed.error && typeof parsed.error === 'object' ? (parsed.error as Record<string, unknown>) : parsed
      const message =
        typeof nested.message === 'string' ? nested.message : typeof parsed.message === 'string' ? parsed.message : null
      if (message) {
        return {
          summary: lead ? `${lead} — ${message}` : message,
          rawDetails: JSON.stringify(parsed, null, 2),
        }
      }
    } catch {
      // Fall through when the braces are not valid JSON.
    }
  }

  if (detail.length > 260) {
    return { summary: `${detail.slice(0, 240).trimEnd()}…`, rawDetails: detail }
  }
  return { summary: detail, rawDetails: null }
}

/** A reply as Markdown. While it is empty the working row at the end of the transcript says what is happening. */
export function AssistantMessage({ content, streaming }: AssistantMessageProps) {
  const trimmed = content.trim()
  if (!trimmed) return null

  const parsedError = streaming ? null : parseErrorReply(trimmed)
  if (!parsedError) {
    return <Markdown text={content} streaming={streaming} richUi />
  }

  return (
    <div className="flex flex-col gap-2">
      {parsedError.prose ? <Markdown text={parsedError.prose} streaming={false} richUi /> : null}
      <ErrorCallout title={parsedError.errorTitle} summary={parsedError.summary} rawDetails={parsedError.rawDetails} />
    </div>
  )
}

function ErrorCallout({ title, summary, rawDetails }: { title: string; summary: string; rawDetails: string | null }) {
  const [expanded, setExpanded] = useState(false)

  return (
    <div
      role="alert"
      className="overflow-hidden rounded-(--radius-block) border border-border bg-card text-[13px] shadow-(--shadow-card)"
    >
      <button
        type="button"
        aria-expanded={expanded}
        onClick={() => setExpanded((open) => !open)}
        className="flex h-8 w-full items-center gap-2 px-2.5 text-left transition-colors hover:bg-surface-hover"
      >
        <AlertCircle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <span className="shrink-0 font-medium text-foreground">{title}</span>
        {!expanded ? (
          <span className="min-w-0 flex-1 truncate text-muted-foreground">{summary}</span>
        ) : (
          <span className="flex-1" />
        )}
        <ChevronRight
          className={`size-3.5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${expanded ? 'rotate-90' : ''}`}
          aria-hidden="true"
        />
      </button>
      <div
        inert={!expanded || undefined}
        aria-hidden={!expanded || undefined}
        className={`grid transition-[grid-template-rows,opacity] duration-200 ease-(--ease-continuity) motion-reduce:transition-none ${
          expanded ? 'grid-rows-[1fr] opacity-100' : 'grid-rows-[0fr] opacity-0'
        }`}
      >
        <div className="min-h-0 overflow-hidden">
          <div className="border-t border-border-subtle px-2.5 py-2 leading-relaxed">
            <p className="break-words text-foreground/85">{summary}</p>
            {rawDetails ? (
              <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-surface-subtle p-2.5 font-mono text-xs leading-relaxed whitespace-pre-wrap text-foreground/80">
                {rawDetails}
              </pre>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  )
}
