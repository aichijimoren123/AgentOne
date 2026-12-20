import { expect, test } from 'bun:test'
import { callbackPage } from './oauth-callback-page.ts'

test('the sign-in result page escapes what it shows, loads nothing, and is never cached', async () => {
  const page = callbackPage({ ok: false, title: 'Could not connect', message: '<script>alert(1)</script> & "x"' })
  expect(page.status).toBe(400)
  const html = await page.text()
  expect(html).not.toContain('<script>')
  expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;x&quot;')
  expect(page.headers.get('content-security-policy')).toContain("default-src 'none'")
  expect(page.headers.get('cache-control')).toBe('no-store')
  expect(page.headers.get('referrer-policy')).toBe('no-referrer')

  const ok = callbackPage({ ok: true, title: 'Connected to Cloudflare', message: 'You can close this tab.' })
  expect(ok.status).toBe(200)
  expect(await ok.text()).toContain('Connected to Cloudflare')
})
