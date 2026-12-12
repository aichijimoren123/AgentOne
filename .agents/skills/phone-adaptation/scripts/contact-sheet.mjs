#!/usr/bin/env node
// Lays screenshots side by side into one image, each captioned with its file name, so a whole flow can be
// looked at in one read.
//
//   node contact-sheet.mjs out.png /tmp/before.png /tmp/after.png ...    (width per shot: CS_WIDTH, default 235)
//
// Needs playwright-core: PW=<path to playwright-core>, or the copy inside the global agent-browser package.
import { execSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { basename, join } from 'node:path'

const [out, ...shots] = process.argv.slice(2)
if (!out || shots.length === 0) {
  console.error('usage: contact-sheet.mjs out.png shot1.png [shot2.png ...]')
  process.exit(2)
}

function findPlaywright() {
  if (process.env.PW) return process.env.PW
  const root = execSync('npm root -g').toString().trim()
  const bundled = join(root, 'agent-browser/node_modules/playwright-core')
  if (existsSync(bundled)) return bundled
  return 'playwright-core'
}

const require = createRequire(import.meta.url)
const { chromium } = require(findPlaywright())
const width = Number(process.env.CS_WIDTH ?? 235)
const figures = shots
  .map((file) => {
    const data = readFileSync(file).toString('base64')
    return `<figure><figcaption>${basename(file, '.png')}</figcaption><img src="data:image/png;base64,${data}"></figure>`
  })
  .join('')
const html = `<html><body style="margin:0;display:flex;flex-wrap:wrap;gap:8px;background:#555;padding:8px;width:max-content;max-width:${(width + 8) * 5 + 8}px">
<style>figure{margin:0}figcaption{font:11px sans-serif;color:#fff}img{width:${width}px;display:block}</style>${figures}</body></html>`

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: (width + 8) * Math.min(5, shots.length) + 8, height: 200 } })
await page.setContent(html)
await page.waitForTimeout(200)
await page.screenshot({ path: out, fullPage: true })
await browser.close()
console.log(out)
