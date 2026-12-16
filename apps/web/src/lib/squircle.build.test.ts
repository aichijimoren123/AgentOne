import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { optimize } from '@tailwindcss/node'

/**
 * Continuous-corner surfaces use native CSS `corner-shape: squircle` and reference the design tokens directly
 * via CSS variables (`--border`, `--hairline-composer`, `--shadow-composer`, `--radius-composer`). This verifies
 * that every token named on a `corner-squircle` surface is defined in index.css across all four themes, and that
 * the production CSS optimizer preserves both the tokens and `corner-shape: squircle`.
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

/** Tokens referenced by surfaces that apply `corner-squircle`. */
const used = new Set<string>([
  '--border',
  '--border-strong',
  '--hairline-composer',
  '--shadow-composer',
  '--radius-composer',
])
for (const file of sourceFiles(SRC)) {
  const text = readFileSync(file, 'utf8')
  if (!/corner-squircle|<Squircle/.test(text) || file.endsWith(join('lib', 'squircle.ts'))) continue
  for (const match of text.matchAll(/(--(?:border|hairline|shadow|radius)[\w-]*)/g)) {
    if (root[match[1]!]) used.add(match[1]!)
  }
}

test('the squircle surfaces name tokens, and index.css defines each of them', () => {
  expect(used.size).toBeGreaterThan(3)
  for (const token of used) expect(root[token], token).toBeDefined()
})

for (const [theme, tokens] of Object.entries(THEMES)) {
  test(`every squircle token survives the production optimizer: ${theme}`, () => {
    const shipped = minified(tokens)
    for (const token of used) {
      expect(shipped[token], `${token} in the ${theme} build`).toBeDefined()
    }
  })
}

test('index.css declares the corner-squircle utility using native CSS corner-shape', () => {
  expect(css).toContain('@utility corner-squircle')
  expect(css).toContain('corner-shape: squircle')
})

test('the production CSS optimizer preserves corner-shape: squircle without stripping it', () => {
  const out = optimize('.corner-squircle { corner-shape: squircle; }', { minify: true }).code
  expect(out).toContain('corner-shape:squircle')
})
