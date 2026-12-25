import { Monitor, Moon, Sun } from 'lucide-react'
import { Segmented } from '@/components/ui/segmented'
import { usePrefs } from '@/state/prefs'
import { SettingsGroup, SettingsRow } from './SettingsGroup'

/**
 * Appearance (DESIGN.md → Settings): how the app looks in this browser. Every choice is an attribute on <html>
 * that swaps tokens (state/prefs.ts, index.css), so it applies at once, everywhere, and before the first paint
 * on the next visit.
 */
export function AppearanceSection() {
  const prefs = usePrefs()
  const { set } = prefs

  return (
    <>
      <SettingsGroup title="Chat">
        <SettingsRow
          label="Conversation steps"
          hint={
            prefs.steps === 'verbose'
              ? "Each turn's steps stay open after it finishes."
              : 'A finished turn folds its steps into “Worked for …”; tap it to open them.'
          }
        >
          <Segmented
            label="Conversation steps"
            value={prefs.steps}
            onChange={(value) => set('steps', value)}
            options={[
              { value: 'default', label: 'Default' },
              { value: 'verbose', label: 'Verbose' },
            ]}
          />
        </SettingsRow>
        <SettingsRow label="Text size" hint="The conversation and the message you are writing.">
          <Segmented
            label="Text size"
            value={prefs.textSize}
            onChange={(value) => set('textSize', value)}
            options={[
              { value: 'small', label: 'Small' },
              { value: 'default', label: 'Default' },
              { value: 'large', label: 'Large' },
            ]}
          />
        </SettingsRow>
      </SettingsGroup>

      <SettingsGroup title="Appearance">
        <SettingsRow label="Theme" hint="System follows your device's light or dark setting.">
          <Segmented
            label="Theme"
            value={prefs.theme}
            onChange={(value) => set('theme', value)}
            options={[
              { value: 'system', label: <Monitor aria-hidden="true" />, title: 'System' },
              { value: 'light', label: <Sun aria-hidden="true" />, title: 'Light' },
              { value: 'dark', label: <Moon aria-hidden="true" />, title: 'Dark' },
            ]}
          />
        </SettingsRow>
        <SettingsRow
          label="Contrast"
          hint="Strong darkens secondary text and lines. Default follows your device's Increase Contrast setting."
        >
          <Segmented
            label="Contrast"
            value={prefs.contrast}
            onChange={(value) => set('contrast', value)}
            options={[
              { value: 'default', label: 'Default' },
              { value: 'strong', label: 'Strong' },
            ]}
          />
        </SettingsRow>
        <SettingsRow label="Font" hint="Default is Google Sans on a computer and the system font on a phone.">
          <Segmented
            label="Font"
            value={prefs.font}
            onChange={(value) => set('font', value)}
            options={[
              { value: 'default', label: 'Default' },
              { value: 'google', label: 'Google Sans' },
              { value: 'inter', label: 'Inter' },
              { value: 'system', label: 'System' },
            ]}
          />
        </SettingsRow>
      </SettingsGroup>
    </>
  )
}
