import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { optimize } from '@tailwindcss/node'
import { resolveRadius, shadowConfig, tokenColor } from './squircle'

/**
 * The squircle surfaces read their edge, lift and radius from CSS tokens at runtime, and the production build
 * rewrites those tokens (the optimizer turns `rgb(10 10 12 / 0.085)` into `#0a0a0c16`). Dev CSS is not
 * optimized, so a token that stops parsing only shows in production, as an edge or a shadow that is silently
 * gone. This runs index.css's tokens through the same optimizer the build uses, in every theme, and checks
 * that each token a squircle surface names still parses.
 */

const SRC = join(import.meta.dir, '..')
const css = readFileSync(join(SRC, 'index.css'), 'utf8')

/** The custom properties declared directly in the first block opened by `selector`. */
function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`)
  if (start === -1) throw new Error(`index.css has no ${selector} block`)
  const body = css.slice(css.indexOf('{', start) + 1, css.indexOf('\n}', start))
  const out: Record<string, string> = {}
  for (const match of body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)) out[match[1]!] = match[2]!.trim()
  return out
}

const root = block(':root')
const dark = block('.dark')
const more = block("html[data-contrast='more']")
const darkMore = block("html.dark[data-contrast='more']")
const THEMES = {
  light: { ...root },
  dark: { ...root, ...dark },
  'light, Strong contrast': { ...root, ...more },
  'dark, Strong contrast': { ...root, ...dark, ...more, ...darkMore },
}

/** The values as the production build ships them. */
function minified(tokens: Record<string, string>): Record<string, string> {
  const source = `:root{${Object.entries(tokens)
    .map(([name, value]) => `${name}:${value};`)
    .join('')}}`
  const code = optimize(source, { minify: true }).code
  const out: Record<string, string> = {}
  for (const match of code.matchAll(/(--[\w-]+):([^;}]+)/g)) out[match[1]!] = match[2]!.trim()
  return out
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return sourceFiles(path)
    return /\.tsx?$/.test(entry.name) && !/\.test\.tsx?$/.test(entry.name) ? [path] : []
  })
}

/** Every token a squircle surface names: edges, lifts and radii, in the files that use the hook or component. */
const used = new Set<string>()
for (const file of sourceFiles(SRC)) {
  const text = readFileSync(file, 'utf8')
  if (!/useSquircle|<Squircle/.test(text) || file.endsWith(join('lib', 'squircle.ts'))) continue
  for (const match of text.matchAll(/['"](--(?:border|hairline|shadow|radius)[\w-]*)['"]/g)) used.add(match[1]!)
}

test('the squircle surfaces name tokens, and index.css defines each of them', () => {
  expect(used.size).toBeGreaterThan(3)
  for (const token of used) expect(root[token], token).toBeDefined()
})

for (const [theme, tokens] of Object.entries(THEMES)) {
  test(`every squircle token still parses after the production optimizer: ${theme}`, () => {
    const shipped = minified(tokens)
    for (const token of used) {
      const value = shipped[token]
      expect(value, `${token} in the ${theme} build`).toBeDefined()
      if (token.startsWith('--shadow')) {
        expect(
          shadowConfig(token, () => value!),
          `${token} = ${value}`,
        ).not.toBeNull()
      } else if (token.startsWith('--radius')) {
        expect(
          resolveRadius(token as `--radius-${string}`, 0, () => value!),
          `${token} = ${value}`,
        ).toBeGreaterThan(0)
      } else {
        expect(tokenColor(value!), `${token} = ${value}`).not.toBeNull()
      }
    }
  })
}

/**
 * Lisse measured each observed element in a `requestAnimationFrame` behind its `ResizeObserver`, so a composer
 * that grew took one frame to get the new `clip-path`: the bottom line of the card, its edge and its shadow were
 * clipped for that frame on every wrap. `patches/@lisse/core@0.7.3.patch` measures inside the observer's own
 * callback instead, before the frame paints. This holds the patch in place: if Lisse is upgraded or reinstalled
 * without it, the composer flickers again, and this fails first.
 */
for (const file of ['index.js', 'index.cjs']) {
  test(`Lisse measures a resized element before the frame paints: ${file}`, () => {
    const path = join(dirname(Bun.resolveSync('@lisse/core', SRC)), file)
    const code = readFileSync(path, 'utf8')
    const start = code.indexOf('new ResizeObserver(')
    expect(start, `no ResizeObserver in ${path}`).toBeGreaterThan(-1)
    const observer = code.slice(start, code.indexOf('})),', start))
    expect(observer).not.toContain('requestAnimationFrame')
    expect(observer).toContain('cancelAnimationFrame')
  })
}
