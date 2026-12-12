// A Playwright walk of a phone flow against the demo stack. Copy to /tmp, edit the FLOW section, then:
//
//   node /tmp/walk.mjs                  light
//   SCHEME=dark PREFIX=d node /tmp/walk.mjs
//
// Needs playwright-core: PW=<path>, or the copy inside the global agent-browser package.
import { execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'

function findPlaywright() {
  if (process.env.PW) return process.env.PW
  const bundled = join(execSync('npm root -g').toString().trim(), 'agent-browser/node_modules/playwright-core')
  return existsSync(bundled) ? bundled : 'playwright-core'
}

const require = createRequire(import.meta.url)
const { chromium, devices } = require(findPlaywright())
const WEB = 'http://127.0.0.1:3101'
const prefix = process.env.PREFIX || 'w'
const browser = await chromium.launch()
const page = await (
  await browser.newContext({ ...devices['iPhone 14'], colorScheme: process.env.SCHEME || 'light' })
).newPage()
const errors = []
page.on('pageerror', (error) => errors.push(String(error)))
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(message.text().slice(0, 200))
})

const sheet = () => page.getByRole('dialog').last()
const shot = async (name) => {
  await page.waitForTimeout(500)
  await page.screenshot({ path: `/tmp/${prefix}-${name}.png` })
}
/** Where the flow is: the open phone sheet's title, history state, and URL. */
const where = async (step) => {
  const title = (await page.locator('[data-phone-sheet]').count())
    ? await page.locator('[data-phone-sheet]').last().getAttribute('data-phone-sheet')
    : '(no sheet)'
  const state = await page.evaluate(() => JSON.stringify(history.state))
  console.log(step.padEnd(24), title.padEnd(22), state, await page.evaluate(() => location.hash))
}
/**
 * Sizes of the first few controls inside a locator: label, height, and the font size of the text a person reads
 * (the element holding the first text, not the button around it, which often keeps a smaller inherited size).
 */
const measure = async (locator, selector = 'button, input, a') =>
  locator.evaluate(
    (root, selector) =>
      [...root.querySelectorAll(selector)].slice(0, 6).map((el) => {
        const box = el.getBoundingClientRect()
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
          acceptNode: (node) => (node.textContent.trim() ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT),
        })
        const text = walker.nextNode()?.parentElement ?? el
        const label = (el.textContent || el.getAttribute('aria-label') || el.placeholder || '').trim().slice(0, 20)
        return `${label} ${Math.round(box.height)}px ${getComputedStyle(text).fontSize}`
      }),
    selector,
  )

await page.goto(`${WEB}/`)
await page.waitForTimeout(2500)
if (await page.getByLabel('Email').count()) {
  await page.getByLabel('Email').fill('demo@example.com')
  await page.getByLabel('Password').fill('demodemo123')
  await page.getByRole('button', { name: 'Sign in' }).click()
  await page.waitForTimeout(2500)
}

// ---- FLOW: replace with the surface under test -------------------------------------------------------------
// When the demo cannot produce the data, answer the request instead:
//   await page.route('**/api/sessions/*/turn-changes', (route) => route.fulfill({ json: { turns: [...] } }))
await page.getByRole('button', { name: /^Settings, signed in as/ }).click()
await page.waitForTimeout(900)
await where('settings')
await shot('settings')
console.log(await measure(sheet()))
await sheet()
  .getByRole('button', { name: /^Models/ })
  .click()
await page.waitForTimeout(1200)
await where('models')
await page.goBack() // the system Back: one page at a time, then closed
await page.waitForTimeout(600)
await where('system back')
// --------------------------------------------------------------------------------------------------------------

console.log('errors:', errors.join(' | ') || 'none')
await browser.close()
