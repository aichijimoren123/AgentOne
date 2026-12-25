import { expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { optimize } from '@tailwindcss/node'
import prettier from 'prettier'
import { smoothCornersCss } from '../../scripts/smooth-corners'

const SRC = join(import.meta.dir, '..')
const css = readFileSync(join(SRC, 'smooth-corners.css'), 'utf8')
/** The declarations, not the `@supports` query. */
const shapes = css.match(/^ +clip-path: shape\([\s\S]*?\);/gm) ?? []

test('smooth-corners.css is what the generator writes from Lisse', async () => {
  const path = join(SRC, 'smooth-corners.css')
  const options = await prettier.resolveConfig(path)
  expect(await prettier.format(smoothCornersCss(), { ...options, filepath: path })).toBe(css)
})

test('the outline depends on the radius and the box only, so a resize needs no script', () => {
  expect(shapes).toHaveLength(3)
  for (const shape of shapes) {
    expect(shape).toContain('100%')
    // The only lengths of its own are zero and the hairline.
    for (const [, px] of shape.matchAll(/([\d.]+)px/g)) expect(['0', '1']).toContain(px!)
  }
})

test('every length that does arithmetic is inside calc(), or the browser drops the whole declaration', () => {
  for (const shape of shapes) {
    let rest = shape.replace(/\s+/g, ' ').replace(/var\([^)]*\)/g, '1px')
    // Take out each calc/min/max from the inside; parentheses left over were never in one.
    for (let last = ''; last !== rest;) {
      last = rest
      rest = rest
        .replace(/\b(?:calc|min|max)\([^()]*\)/g, '1px')
        .replace(/(\b(?:calc|min|max)\([^()]*)\(([^()]*)\)/g, '$1$2')
    }
    expect(rest.replace('shape(', '').replace(/\);$/, '')).not.toMatch(/[()*+]/)
  }
})

test('the production optimizer keeps every shape()', () => {
  const out = optimize(css, { minify: true }).code
  // It may write a shared shape once per selector.
  expect(out.match(/clip-path:shape\(/g)?.length).toBeGreaterThanOrEqual(3)
  expect(out).toContain('evenodd from')
})

test('Lisse only runs in the generator, never in the app', () => {
  const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter(
    (file) => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file),
  )
  for (const file of files) expect(readFileSync(join(SRC, file), 'utf8'), file).not.toContain("from '@lisse/")
})
