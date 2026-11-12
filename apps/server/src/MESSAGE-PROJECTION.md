# Phase 1: message lines on official Pi

`message-tools.ts` registers the desk's `send_message({ text })` through the official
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
Schedules, webhooks, task sources and push delivery are not built yet.
