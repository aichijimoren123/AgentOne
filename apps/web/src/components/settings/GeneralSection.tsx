import { Segmented } from '@/components/ui/segmented'
import { APPROVAL_MODE_OPTIONS } from '@/components/composer/approval-modes'
import { usePrefs } from '@/state/prefs'
import { SettingsGroup, SettingsRow } from './SettingsGroup'

/** ⌘ on Apple keyboards, Ctrl elsewhere, the way the composer reads the key. */
function modKey() {
  return typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent)
    ? '⌘'
    : 'Ctrl'
}

/**
 * General (DESIGN.md → Settings): how the agent runs for this browser. The permissions a new chat starts
 * with, and how the composer sends. Both are this browser's choices (state/prefs.ts).
 */
export function GeneralSection() {
  const defaultApproval = usePrefs((state) => state.defaultApproval)
  const midTurn = usePrefs((state) => state.midTurn)
  const sendKey = usePrefs((state) => state.sendKey)
  const set = usePrefs((state) => state.set)
  const mode = APPROVAL_MODE_OPTIONS.find((option) => option.value === defaultApproval) ?? APPROVAL_MODE_OPTIONS[0]
  const mod = modKey()

  return (
    <>
      <SettingsGroup
        title="Global Permissions"
        footer="Each chat can change its own permissions later, from its menu or with /permissions."
      >
        <SettingsRow
          label="Permission preset"
          hint={
            <>
              What a new chat may do without asking.{' '}
              <span className={mode.caution ? 'text-destructive' : undefined}>{mode.description}.</span>
            </>
          }
        >
          <Segmented
            label="Permission preset"
            value={defaultApproval}
            onChange={(value) => set('defaultApproval', value)}
            options={APPROVAL_MODE_OPTIONS.map((option) => ({
              value: option.value,
              label: option.pillLabel,
              title: option.title,
              caution: option.caution,
            }))}
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Input Box">
        <SettingsRow
          label="Queued messages"
          hint={
            midTurn === 'queue'
              ? `While the agent works, a message waits for the end of the turn. ${mod} Enter sends it into the turn now.`
              : `While the agent works, a message goes into the turn now. ${mod} Enter queues it for the end instead.`
          }
        >
          <Segmented
            label="Queued messages"
            value={midTurn}
            onChange={(value) => set('midTurn', value)}
            options={[
              { value: 'queue', label: 'Queue' },
              { value: 'steer', label: 'Send Immediately' },
            ]}
          />
        </SettingsRow>
        <SettingsRow
          label="Send message"
          hint={`Which key sends from a keyboard; the other adds a line. On a phone's keyboard, Return always adds a line.`}
        >
          <Segmented
            label="Send message"
            value={sendKey}
            onChange={(value) => set('sendKey', value)}
            options={[
              { value: 'enter', label: 'Enter' },
              { value: 'mod-enter', label: `${mod} Enter`, title: `${mod === '⌘' ? 'Command' : 'Control'} Enter` },
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  )
}
