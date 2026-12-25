import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const SRC = join(import.meta.dir, '..')
const css = readFileSync(join(SRC, 'index.css'), 'utf8')

test('titles wrap into even lines, except the heading a reply is still writing', () => {
  expect(css).toMatch(/h1,\s*h2,\s*h3,\s*h4 \{\s*text-wrap: balance;/)
  expect(css).toMatch(/\.markdown\[data-streaming\] > :is\(h1, h2, h3, h4\):last-child \{\s*text-wrap: wrap;/)
})
