import cloudflare from '../../assets/apps/cloudflare.svg'
import context7 from '../../assets/apps/context7.svg'
import deepwiki from '../../assets/apps/deepwiki.svg'
import exa from '../../assets/apps/exa.svg'
import figma from '../../assets/apps/figma.svg'
import github from '../../assets/apps/github.svg'
import linear from '../../assets/apps/linear.svg'
import microsoft from '../../assets/apps/microsoft.svg'
import notion from '../../assets/apps/notion.svg'
import sentry from '../../assets/apps/sentry.svg'
import stripe from '../../assets/apps/stripe.svg'
import supabase from '../../assets/apps/supabase.svg'

/**
 * Bundled app marks (`assets/apps/*.svg`). Static imports so both Vite and Bun's bundler serve them
 * without relying on `import.meta.glob`.
 */
const icons: Record<string, string> = {
  cloudflare,
  context7,
  deepwiki,
  exa,
  figma,
  github,
  linear,
  microsoft,
  notion,
  sentry,
  stripe,
  supabase,
}

export function appIconUrl(key: string): string | null {
  return icons[key] ?? null
}
