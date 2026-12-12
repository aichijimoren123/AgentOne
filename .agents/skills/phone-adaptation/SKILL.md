---
name: phone-adaptation
description: Adapts an Agent Desk screen, form, card, or panel to phones (below 768px) the way the phone pages already in the app are built, following Apple's HIG through the apple-design skill. Covers the audit (measure in an iPhone viewport), choosing the phone pattern (sheet, picker sheet, grouped settings page, pushed page), building on the shared phone components, history and keyboard handling, the checks, and the PR. Use when the user asks to adapt, fit, or make something work on mobile or phone, says a component "isn't adapted to mobile yet" (移动端适配, 适配移动端, 手机上), shares an iPhone screenshot of a screen that looks like the desktop shrunk, or asks to repeat the phone work on another component.
---

# Phone adaptation (Agent Desk)

Make one surface feel native on a phone without touching desktop. The app already has a phone vocabulary; the job is almost always to apply it, not to invent one. Read `DESIGN.md` → Phone before starting; it is the spec, and every change updates it.

The principles come from the `apple-design` skill (`.agents/skills/apple-design`, HIG pages under `references/hig/`). Cite a page when a decision rests on it (`sheets.md`, `entering-data.md`, `text-fields.md`, `virtual-keyboards.md`, `accessibility.md`).

## Workflow

Copy this checklist and keep it current:

```
- [ ] 1. Branch from the latest main
- [ ] 2. Audit on a phone: screenshot and measure the "before"
- [ ] 3. Choose the phone pattern (table below) and say why
- [ ] 4. Build on the shared phone pieces; desktop untouched
- [ ] 5. History, keyboard, portals: the three traps
- [ ] 6. Tests that follow the feature (never delete or weaken old ones)
- [ ] 7. Walk it in the phone browser, light and dark; contact sheet
- [ ] 8. DESIGN.md → Phone, bun run check, commit, PR
```

### 1. Branch

```bash
git checkout main && git pull --ff-only && git checkout -b feat/phone-<surface>
bun install   # main may have added a dependency
```

Work stacked on an unmerged PR only when it depends on it; otherwise branch from `origin/main` so each PR merges alone.

### 2. Audit

Start the demo stack and take the "before" (see [Tools](#tools)). For each element on the surface record, in an iPhone 14 viewport (390 wide):

- text sizes (anything under 15px on a phone is a finding; body is 17px),
- hit targets (under 44px is a finding; rows at least 48px),
- what a tap does (does it open a desktop popover, dialog, or the full side panel?),
- page length (`scrollHeight`; several screens of inline content is a finding),
- whether it raises the keyboard on open, and which keyboard.

Measure with `getBoundingClientRect` and `getComputedStyle`, not by eye. Report findings as a table: surface, problem with numbers, HIG page. Ask before building only when the direction is genuinely open; a request like "adapt this" with a clear target means build.

### 3. Choose the pattern

| The surface is… | Phone pattern | Built on |
| --- | --- | --- |
| A choice among a few options (model, permissions, project, worktree) | Picker sheet from the bottom, rows with a check | `BottomSheet` (`components/common`) |
| A quick task or a tool with pages (settings, add workspace, a turn's changes) | Large sheet over the page (~92%), pages inside with Back | `PhoneSheet` `size="large"` + `useSheetHistory` |
| Settings or a form | iOS grouped page: one thing per page, collections as a row with a count, forms on their own page | `components/mobile/phone-form.tsx` |
| A desktop dialog | A sheet; Cancel/✕ on the left, the action (Add, Save) in the title bar | `PhoneSheet` + `PhoneBarAction` |
| An inline card in the transcript | Phone card: 48px rows, Body names, counts in Subhead; a tap opens a sheet, never the desktop side panel | `useSquircle` card + a `PhoneSheet` |
| A destructive action | Red row at the bottom of its page, confirmed in an action sheet | `PhoneButtonRow tone="destructive"` + `PhoneConfirmSheet` |

Rules that decide most cases:

- **One thing per page.** Nothing edits in place inside a list; an item or a form gets its own page.
- **Choose before typing** (`entering-data.md`): offer a list (folders, chats, models) and keep typing as the fallback page.
- **Prefer a sheet to a pushed page** for anything you return from; the dimmed page stays in sight.
- **Simplest row that works**: names only unless the detail changes the choice.
- **Desktop does not change.** Branch on `useMediaQuery('(max-width: 767px)')` and render a phone component; share data, not markup.

### 4. Build

Reuse before writing. The shared pieces and their contracts are in [reference.md](reference.md); read it before adding a component.

- **Move data logic into a `*-data.ts` hook** (`models-data.ts`, `account-data.ts`, `background-data.ts`, `use-turn-diff.ts`) so desktop and phone share loading and saving. The desktop component switches to the hook and keeps its markup; its tests must still pass untouched.
- **Cache the last load** in the hook module (`let lastX = …`) so a page pushed on top shows data at once instead of a blank frame.
- **iOS text styles only** (`text-body`, `text-subhead`, `text-footnote`, `text-headline`, `text-title-3`, `text-large-title`); colors only from tokens; press wash `active:bg-foreground/12 active:duration-0`.
- **Inputs at 17px** (iOS zooms below 16px), with `type`, `autocomplete`, `autocapitalize="off"` / `autocorrect="off"` for paths, keys and URLs, `inputMode` for numbers, `enterKeyHint` (`next` between fields, `go`/`done` on the last).
- **Validate as typed** (`entering-data.md`): red Footnote under the card; the title-bar action stays gray until the form can go.
- **Heavy libraries load on first use** (`lazyNamed` from `lib/lazy.ts`), e.g. the diff viewer.

### 5. The three traps

These broke real flows during this work; check each one.

1. **History.** Every sheet with pages takes history entries through `useSheetHistory(key, open, onDepth)`: one when it opens, one per page. The system Back walks back inside, then closes. ✕ and swipe drop the entries. After an action that navigates (opening what was just added), call `leave(then)` so the entries go *before* the new page is pushed, or the unwind undoes it.
2. **Portals bubble.** React carries a portal's events up the component tree. A `<form>` inside a sheet opened from inside the composer submitted the composer too and sent the draft. Any form in a sheet calls `event.stopPropagation()` in its submit handler.
3. **Nested dialogs.** Base UI leaves out the backdrop of a dialog opened inside another dialog; give the inner backdrop `forceRender`. A zustand selector that builds a new array or object each call loops forever; select raw state and derive outside the selector.

### 6. Tests

Follow `AGENTS.md`: never delete tests, never add `skip`/`todo`, keep assertions; list any unavoidable change in the commit and PR. New phone behavior gets its own test file next to the component.

- Fake a phone: `window.matchMedia = (q) => ({ matches: q === '(max-width: 767px)', … })`.
- Stub `globalThis.fetch` per path and record calls; assert request bodies.
- happy-dom quirks: `history.back()` neither moves nor fires `popstate` (simulate with `replaceState` + `dispatchEvent(new PopStateEvent('popstate'))`); history starts at `about:blank`, so push a page entry in `beforeEach`; `history.go` lands a tick later, so `await` ~20ms in `afterEach`; read `enterkeyhint` with `getAttribute`.
- A bug fix gets a test that fails without the fix (revert the line, see it fail, restore).

### 7. Walk it

Script the flow in Playwright against the demo stack (iPhone 14 device, `colorScheme` light and dark): open, every page, system Back each level, the Back button, ✕, a swipe (Escape), the action. Log the sheet title, the history depth, and page errors at each step. Then build a contact sheet and look at it. Compare console errors against main before blaming the change.

When the demo cannot produce the data (the demo model only runs `ls`), answer the requests with `page.route(...)` fixtures rather than skipping the check.

### 8. Ship

- `DESIGN.md` → Phone: describe the surface (sizes, rows, what each tap does, history) in the file's style.
- `bun run check` (format, lint, types, tests): all green, test count not lower. The server's `Cannot use a closed database` lines are log noise. Lint warnings must not grow; compare the set against main.
- Commit message and PR body in English, plain and specific: why (with the measured numbers), what changed per surface, shared pieces, what was checked and how, tests. See [reference.md](reference.md) → PR template.
- Kill the demo servers when done; never kill the user's own dev server.

## Tools

Scripts are meant to be run, from the repo root:

```bash
.agents/skills/phone-adaptation/scripts/demo-stack.sh start   # server :3111, web :3101 (demo model)
.agents/skills/phone-adaptation/scripts/demo-stack.sh seed    # owner demo@example.com / demodemo123, three projects
.agents/skills/phone-adaptation/scripts/demo-stack.sh reset   # wipe the demo data, start, seed
.agents/skills/phone-adaptation/scripts/demo-stack.sh stop
node .agents/skills/phone-adaptation/scripts/contact-sheet.mjs out.png /tmp/a.png /tmp/b.png …
```

`walk-template.mjs` is a Playwright starting point (sign in, open a workspace, measure, log history); copy it to `/tmp` and edit the flow. It needs `PW` pointing at a `playwright-core` install (the scripts look for one under the `agent-browser` global package).

## Additional resources

- Shared phone components, hooks, sizes, and the PR template: [reference.md](reference.md)
- Worked examples from the PRs that built the pattern: [examples.md](examples.md)
