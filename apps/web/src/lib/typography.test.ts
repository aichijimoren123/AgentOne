import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..')
const css = readFileSync(join(SRC, 'index.css'), 'utf8')

test('titles wrap into even lines, except the heading a reply is still writing', () => {
  expect(css).toMatch(/h1,\s*h2,\s*h3,\s*h4 \{\s*text-wrap: balance;/)
  expect(css).toMatch(/\.markdown\[data-streaming\] > :is\(h1, h2, h3, h4\):last-child \{\s*text-wrap: wrap;/)
})

test('the last block of a reply has no margin under it, so a step after it is as close as one before it', () => {
  const at = (selector: string) => css.indexOf(`${selector} {`)
  const blocks = /\.markdown :is\(p, [^{]*(?= \{\s*margin: 0 0 1em;)/.exec(css)?.[0] ?? ''
  expect(blocks).toContain('blockquote')
  // The rule that clears it comes first, so it wins only while no class in the list raises this one to its weight.
  expect(at('.markdown > :last-child')).toBeGreaterThan(-1)
  expect(blocks.replace(/:where\([^)]*\)/g, '').match(/\./g)).toHaveLength(1)
})

test('font sizes are whole pixels, so every label sits on a step of the scale', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((file) => /\.(tsx?|css)$/.test(file))
  expect(files.length).toBeGreaterThan(100)
  const strays = files
    .filter((file) => !file.includes('.test.'))
    .flatMap((file) =>
      [...readFileSync(join(SRC, file), 'utf8').matchAll(/text-\[\d*\.\d+px\]|font-size:\s*\d*\.\d+px/g)].map(
        (match) => `${file}: ${match[0]}`,
      ),
    )
  expect(strays).toEqual([])
})
