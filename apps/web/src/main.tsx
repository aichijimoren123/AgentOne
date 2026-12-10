import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { TooltipProvider } from '@/components/ui/tooltip'
import App from './App.tsx'
import './index.css'
import { followSystemColorScheme } from './lib/color-scheme'

// index.html set the first frame's theme; this keeps it in step when the OS appearance changes.
followSystemColorScheme()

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
      </TooltipProvider>
    </StrictMode>,
  ),
)
