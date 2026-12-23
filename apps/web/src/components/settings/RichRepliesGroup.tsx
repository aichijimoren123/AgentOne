import { Switch } from '@/components/ui/switch'
import { useRichReplies } from './rich-replies-data'
import { SettingsGroup, SettingsRow } from './SettingsGroup'

/** General → Replies: the host's switch for rich replies. Nothing while the host has no answer. */
export function RichRepliesGroup() {
  const { enabled, error, change } = useRichReplies()
  if (enabled === null) return null
  return (
    <SettingsGroup
      title="Replies"
      footer={error ? <span className="text-destructive">{error}</span> : 'Applies to every chat on this host.'}
    >
      <SettingsRow
        label="Rich replies"
        hint="The agent can answer with cards, metrics, and tables where they read better than text. Off: it writes plain Markdown; replies you already have keep their look."
      >
        <Switch aria-label="Rich replies" checked={enabled} onCheckedChange={(next) => void change(next)} />
      </SettingsRow>
    </SettingsGroup>
  )
}
