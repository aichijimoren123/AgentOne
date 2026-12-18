#!/usr/bin/env bash
# The demo stack for checking phone work: the server on :3111 (demo model, its own data folder) and the web app
# on :3101. Run from the repository root.
#
#   demo-stack.sh start   start both (no-op for what is already listening)
#   demo-stack.sh seed    create the owner account (demo@example.com / demodemo123) and three projects
#   demo-stack.sh reset   stop, wipe the demo data and plugins folders, start, seed
#   demo-stack.sh stop    stop both (only these ports; never the user's own dev server)
set -euo pipefail

SERVER_PORT=3111
WEB_PORT=3101
DATA=/tmp/agent-desk-preview-data
PI_DIR=/tmp/agent-desk-preview-pi
# Agent Plugins install under ~/.agents/plugins unless told otherwise; the demo keeps its own, so a walk that
# installs a plugin never touches the real one.
PLUGINS_DIR=/tmp/agent-desk-preview-plugins
ORIGIN="http://127.0.0.1:${WEB_PORT}"
ROOT="$(git rev-parse --show-toplevel)"

listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null; }

# The background servers get every standard stream redirected, and `cd` runs before them rather than in an
# `a && b &` list (which backgrounds a subshell that keeps this script's stdout), so a caller piping this
# script's output into `tail` is not left waiting for the servers to exit.

start() {
  if [ -z "$(listening $SERVER_PORT)" ]; then
    (cd "$ROOT" || exit; AGENT_DESK_DEMO=1 AGENT_DESK_SERVER_PORT=$SERVER_PORT AGENT_DESK_WEB_PORT=$WEB_PORT \
      PI_CODING_AGENT_DIR=$PI_DIR AGENT_PLUGINS_DIR=$PLUGINS_DIR PORT=$SERVER_PORT AGENT_DESK_DATA=$DATA AGENT_DESK_WEB=$ORIGIN \
      AGENT_DESK_ORIGINS=$ORIGIN nohup bun run apps/server/src/index.ts >/tmp/ad-server.log 2>&1 </dev/null &)
  fi
  if [ -z "$(listening $WEB_PORT)" ]; then
    (cd "$ROOT" || exit; AGENT_DESK_SERVER_PORT=$SERVER_PORT nohup bun run --cwd apps/web vite --port $WEB_PORT \
      --host 127.0.0.1 >/tmp/ad-web.log 2>&1 </dev/null &)
  fi
  for _ in $(seq 1 30); do
    [ -n "$(listening $SERVER_PORT)" ] && [ -n "$(listening $WEB_PORT)" ] && break
    sleep 0.5
  done
  echo "server :$SERVER_PORT  web $ORIGIN  (logs /tmp/ad-server.log, /tmp/ad-web.log)"
}

seed() {
  node --input-type=module -e "
    const base = 'http://127.0.0.1:${SERVER_PORT}'
    const o = { origin: '${ORIGIN}', 'content-type': 'application/json' }
    const account = { email: 'demo@example.com', password: 'demodemo123', label: 'seed' }
    let res = await fetch(base + '/auth/register', { method: 'POST', headers: o, body: JSON.stringify(account) })
    if (!res.ok) res = await fetch(base + '/auth/login', { method: 'POST', headers: o, body: JSON.stringify(account) })
    if (!res.ok) throw new Error('sign in failed: ' + res.status)
    const h = { ...o, cookie: res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ') }
    const have = (await (await fetch(base + '/api/projects', { headers: h })).json()).projects ?? []
    for (const [name, path] of [['AgentOne', '${ROOT}'], ['scratch', '/tmp'], ['home', process.env.HOME]]) {
      if (have.some((p) => p.workspacePath === path)) continue
      const r = await fetch(base + '/api/projects', { method: 'POST', headers: h, body: JSON.stringify({ name, workspacePath: path }) })
      console.log('project', name, r.status)
    }
    console.log('signed in as demo@example.com / demodemo123')
  "
}

stop() {
  for port in $SERVER_PORT $WEB_PORT; do
    for pid in $(listening "$port"); do kill "$pid" 2>/dev/null || true; done
  done
  echo stopped
}

case "${1:-}" in
  start) start ;;
  seed) seed ;;
  reset) stop; sleep 1; rm -rf "$DATA" "$PLUGINS_DIR" "$PI_DIR/agent-plugins.json"; start; sleep 2; seed ;;
  stop) stop ;;
  *) echo "usage: $0 start|seed|reset|stop" >&2; exit 2 ;;
esac
