/**
 * The page a browser lands on after approving an MCP server's sign-in through the hub
 * (docs/plan/mcp-oauth-hub-callback.md). It only says how it went: the Agent Desk page that started the
 * sign-in hears the same answer over its status stream and moves on by itself.
 *
 * Its URL carries an authorization code, so it loads nothing, sends no referrer, and is never cached;
 * everything shown is escaped.
 */

export type CallbackPageResult =
  { ok: true; title: string; message: string } | { ok: false; title: string; message: string }

const HEADERS = {
  'content-type': 'text/html; charset=utf-8',
  'cache-control': 'no-store',
  'referrer-policy': 'no-referrer',
  'x-content-type-options': 'nosniff',
  'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (char) =>
    char === '&' ? '&amp;' : char === '<' ? '&lt;' : char === '>' ? '&gt;' : char === '"' ? '&quot;' : '&#39;',
  )
}

export function callbackPage(result: CallbackPageResult, status = result.ok ? 200 : 400) {
  const mark = result.ok ? '✓' : '!'
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<title>${escapeHtml(result.title)} · Agent Desk</title>
<style>
  :root { color-scheme: light dark; --bg: #f5f5f4; --card: #fff; --fg: #1c1917; --muted: #57534e; --ok: #16a34a; --bad: #dc2626; }
  @media (prefers-color-scheme: dark) { :root { --bg: #0c0a09; --card: #1c1917; --fg: #f5f5f4; --muted: #a8a29e; --ok: #4ade80; --bad: #f87171; } }
  body { margin: 0; min-height: 100dvh; display: grid; place-items: center; background: var(--bg); color: var(--fg);
    font: 16px/1.45 -apple-system, BlinkMacSystemFont, "SF Pro Text", "Segoe UI", system-ui, sans-serif; }
  main { box-sizing: border-box; width: min(100% - 32px, 420px); padding: 28px 24px; border-radius: 22px; background: var(--card); text-align: center; }
  .mark { display: inline-grid; place-items: center; width: 52px; height: 52px; border-radius: 50%; font-size: 26px; font-weight: 600; color: #fff;
    background: ${result.ok ? 'var(--ok)' : 'var(--bad)'}; }
  h1 { margin: 16px 0 6px; font-size: 22px; font-weight: 600; letter-spacing: -0.01em; }
  p { margin: 0; color: var(--muted); font-size: 15px; }
</style>
</head>
<body>
<main>
  <div class="mark" aria-hidden="true">${mark}</div>
  <h1>${escapeHtml(result.title)}</h1>
  <p>${escapeHtml(result.message)}</p>
</main>
</body>
</html>
`
  return new Response(html, { status, headers: HEADERS })
}
