import { ChevronRight } from 'lucide-react'
import { useChat } from '@/state/chat-context'
import { SettingsGroup, SettingsRow } from './SettingsGroup'

const code = 'rounded bg-black/[0.05] px-1 py-px font-mono text-[12px]'

/**
 * Read-only for now: what pi can reach with the credentials on the server machine.
 * Adding and editing model sources from here is the next milestone (M1).
 */
export function ModelsSection() {
  const { models, modelsLoaded, model } = useChat()
  const providers = [...new Set(models.map((item) => item.provider))]

  return (
    <SettingsGroup
      title="Available models"
      footer={
        <>
          From pi on the server machine: its saved logins and API key environment variables. To add one, run{' '}
          <code className={code}>pi</code> there and then <code className={code}>/login</code>, or set a key such as{' '}
          <code className={code}>ANTHROPIC_API_KEY</code> before starting the server.
        </>
      }
    >
      {!modelsLoaded ? <SettingsRow label="Loading…" /> : null}
      {modelsLoaded && models.length === 0 ? (
        <SettingsRow label="No models available" hint="pi has no credentials it can use yet." />
      ) : null}
      {providers.map((provider) => {
        const list = models.filter((item) => item.provider === provider)
        return (
          <details key={provider} className="group">
            <summary className="flex cursor-pointer list-none items-center gap-2 py-3 select-none [&::-webkit-details-marker]:hidden">
              <ChevronRight
                className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-90"
                aria-hidden="true"
              />
              <span className="min-w-0 flex-1 truncate text-[14px]">{provider}</span>
              <span className="shrink-0 text-[13px] text-muted-foreground">
                {list.length} {list.length === 1 ? 'model' : 'models'}
              </span>
            </summary>
            <ul className="pb-2.5 pl-6">
              {list.map((item) => (
                <li key={item.id} className="flex items-center gap-3 py-1 text-[13px]">
                  <span className="min-w-0 flex-1 truncate">{item.name}</span>
                  {item.id === model ? (
                    <span className="shrink-0 text-xs text-muted-foreground">Selected in this browser</span>
                  ) : null}
                  {item.reasoning ? <span className="shrink-0 text-xs text-muted-foreground">Thinking</span> : null}
                </li>
              ))}
            </ul>
          </details>
        )
      })}
    </SettingsGroup>
  )
}
