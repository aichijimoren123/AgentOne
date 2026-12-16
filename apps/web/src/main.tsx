import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { KeyboardDebugHud } from '@/components/dev/KeyboardDebugHud'
import { keyboardDebugEnabled } from '@/components/dev/keyboard-debug'
import { TooltipProvider } from '@/components/ui/tooltip'
import App from './App.tsx'
import './index.css'
import { followDisplayPrefs } from './state/prefs'

// index.html set the first frame from the saved Appearance settings; this keeps <html> in step with them and
// with the OS (appearance, contrast) while the page is open.
followDisplayPrefs()

/**
 * The built stylesheet link sits after #root (see `stylesheetAfterBoot` in vite.config.ts) so the inline
 * "Connecting…" card paints first. Chrome holds this script until that sheet loads; Safari does not, so wait
 * for it here and never render the app unstyled. In dev Vite injects styles from JS and there is no link.
 */
function stylesheetsLoaded() {
  const pending = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')].filter(
    (link) => !link.sheet,
  )
  return Promise.all(
    pending.map(
      (link) =>
        new Promise<void>((done) => {
          link.addEventListener('load', () => done(), { once: true })
          link.addEventListener('error', () => done(), { once: true })
        }),
    ),
  )
}

void stylesheetsLoaded().then(() =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <TooltipProvider delay={400}>
        <App />
        {/* `?kbdebug` on a phone: what Safari reports while the keyboard is up (docs: the HUD's comment). */}
        {keyboardDebugEnabled() ? <KeyboardDebugHud /> : null}
      </TooltipProvider>
    </StrictMode>,
  ),
)
