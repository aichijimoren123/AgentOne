# Phase 1: message lines on official Pi

`message-tools.ts` registers the desk's `send_message({ text, last? })` through the official
Pi extension API, loaded by `DefaultResourceLoader.extensionFactories` in `agent.ts`.
It returns only `ok`; it does not inject messages. The registration list owns local
presentation metadata because official Pi 1.5.1 has no presentation flag or bubble events.
The explicit session tool allowlist includes these local tools. Mutation approvals remain unchanged.

## Projection and recovery

The backend captures public assistant events and records completed call IDs only on
`toolcall_end`. `message-projection.ts` turns that desk snapshot into display rows.
Incomplete message-tool arguments are never visible, including after interruption.
Without message tools the old text concatenation and text-before-tools layout remain.
With message tools each completed call gets its own line, exact ordinary-text block
duplicates disappear, and remaining ordinary text has at most one trailing row.
Ordinary tools retain execution results and approvals, ordered by source content positions.

`display_sources` stores display snapshots, completed-call boundaries, local presentation
names, lifecycle and ordering, separate from Pi's canonical JSONL. A source is one
AssistantMessage, not a user turn. `projection-store.ts` transactionally materializes rows;
rebuilding the same source is idempotent and preserves existing tool outcomes.
Additive SQLite columns/indexes/table do not bump the historical schema version or drop data.
Old rows retain their order. Restart marks unfinished display sources interrupted.
This is recovery from durable desk snapshots, not an importer for arbitrary Pi JSONL files.

Official Pi emits `message_end` before persisting its session entry and exposes no
post-persist event. Pending bindings are resolved through public SessionManager entries
on subsequent events and after prompt completion. Row IDs remain stable; `sourceEntryId`
is rebound separately. After a crash an unbound source can bind on session open by unique
timestamp/content match. Ambiguous or never-persisted sources stay explicitly unbound.
Pi JSONL alone does not store our completed-call boundaries; do not guess them on restore.

Snapshots are written in batches, not per token (`agent.ts`: `queueSnapshot` / `flush` /
`drainWrites`; [plan](../../../../docs/plan/sqlite-writes.md)): the first batch after 10ms, then
at most every 100ms, and at once on `toolcall_start`, `toolcall_end`, `message_end`, before a tool starts or asks for
approval, and before the turn settles. A source is rebound only after its newest snapshot is
written. A failed write stays in memory and is retried with backoff.

Two hints ride on live projections and are not columns ([plan](../../../../docs/plan/turn-text-phase.md)).
`answer` on a text row: the provider marked it as the turn's reply before its first word (OpenAI's
`phase: final_answer`, which pi shows as a partial `stopReason` of `stop` at `text_start`). `preparing` on the
event: the tool whose arguments are being written. A text row is `complete` once the model has moved on from it.

The `projection` SSE event replaces **all rows of one source**, carries retracted IDs,
and includes authoritative row text, status, source-entry binding and `{group, position}`
order. Apply it atomically, including empty replacements. Snapshots replace client state
on reconnect; they do not union absent provisional rows back in. User inserts also publish
upserts so other browsers receive them. No Pi package or projection logic ships to browsers.
Current full-width Markdown row components and styling are unchanged.

## Verification

Run from the repository root:

- `bun run test`
- `bun run typecheck`
- `bun run --filter @agent-desk/web build`

Tests use the real installed SDK and its faux provider, in-memory HTTP/SSE, and temporary
SQLite files. They cover actual extension declaration/execution, canonical model transcript,
early visibility, abort/unfinished calls, ordering, deduplication, replay, entry binding,
replace/retract, restart, non-destructive migration and existing approval behavior.
No live provider credentials or development server are required.

## Wake layer, stage 1 (implemented)

`wake-store.ts` keeps `wake_events` (additive table; `sessions.last_model` added the same way).
`wake.ts` drains it one batch per chat: claim every due pending event, ask the model through
`modelRuntime.completeSimple` with a single `decide({ notify, reason })` tool (nothing touches the
Pi session; anything but a well-formed call is silence), and only on `notify` call
`agent.runWake()`. That sends a `customType: 'agent-desk.wake'` custom message with
`triggerTurn: true`, so Pi records it as `custom_message` (model sees a user-role text; no desk user
row), and the reply flows through the unchanged projection/SSE pipeline. Wake turns refuse
bash/edit/write without waiting (`denied`, not terminated). Busy chats keep events until the
settled session event. Judge failures retry with backoff (3 attempts); turn failures are never
retried. On restart, `judging` batches requeue; `speaking` batches requeue only when the Pi JSONL
has no entry with their `details.batchId`. Manual entry: `POST /api/sessions/:id/wake`
(admin code off-machine), audit at `GET /api/sessions/:id/wakes`, `POST /api/wakes/:id/cancel`.
Rules (`wake-policy.ts`) run before the judge and again before speaking; they only hold or drop,
never decide to speak. Master switch off or chat muted (`sessions.wake_enabled`) → `suppressed`.
Quiet hours (`HH:MM` in an IANA zone) and limits (per chat per rolling hour, all chats per rolling
24 h, counted per batch) → back to `pending` with `hold` and a later `available_at`, not an
attempt. Changing the policy (`PUT /api/wake-policy`) or a chat's switch (`PATCH /api/sessions/:id`
`{ wakeEnabled }`) re-checks held events at once. Policy lives in `desk_settings`.
Schedules (`schedule.ts`, `schedule-store.ts`, `scheduler.ts`): one-off (`inMinutes`/`at`), daily at
a local time with optional weekdays (DST-safe), or every N ≥ 15 minutes, stored in `wake_schedules`.
One timer for the soonest run; a due run becomes a `schedule` wake event and moves the schedule on
in one transaction (dedupe key `schedule:<id>:<scheduledFor>`), so a crash neither repeats nor
loses it. Runs missed while the server was down collapse into one late event. A waiting repeat
expires at the next run instead of stacking. The agent manages them with `create_schedule`,
`list_schedules`, `cancel_schedule` (ordinary tool rows, limited to its own chat, refused in wake
turns). HTTP: `GET /api/schedules`, `GET|POST /api/sessions/:id/schedules`,
`PATCH|DELETE /api/schedules/:id`, `POST /api/schedules/:id/run`.
A schedule may carry an approved `command` (a check): firing queues a task instead of an event.

Tasks (`tasks.ts`, `task-store.ts`, `task-tools.ts`): `start_background_task` is gated like bash;
the runner spawns `bash -c` in its own process group in the workspace (4 at once, 20 queued+running,
timeout, output tail). The end becomes a `task` wake event (`dedupe task:<id>`) with exit code,
status and output; cancelled tasks wake nobody; restart reports running ones as interrupted.

Webhooks (`webhooks.ts`): `POST /api/hooks/:id` outside cookie auth, HMAC-SHA256 of the raw body
(`X-Hub-Signature-256` / `X-Agent-Desk-Signature`) or `Authorization: Bearer <secret>`; 64 KB, 60
per hour, dedupe by delivery id or body hash per 10 minutes. Creating one needs an admin code.

Urgent (set by the user on a webhook or schedule, never by event data) skips quiet hours only.
Wake turns tag their rows (`messages.wake`), set `sessions.run_kind = 'wake'` and
`last_wake_at`; a user message during one is queued (`pending`) and moved below it when it ends.
A messages-only step with one call marked `last` returns `terminate` and ends the turn; an empty
error reply right after a messages-only step ends it too, with no error row and no retry.
Recovery marks a delivered batch `notified` when its rows already showed text.

Push (`push.ts`): VAPID keys in `desk_settings`, RFC 8291 aes128gcm, per-device subscriptions
(dropped on 404/410 or revoke). Sent after a notifying wake turn; `apps/web/public/sw.js` shows it
unless a desk tab is focused. Needs https or localhost in the browser.
