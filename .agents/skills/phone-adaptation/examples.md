# Worked examples

Each is a PR that applied this workflow. The numbers are the audit; the rest is what the pattern turned into.

## Settings forms → grouped pages (#41, #42)

**Audit.** Account was 4904px tall (about six screens): every signed-in browser inline with a 28px Revoke. Models was 2536px with a 200-row provider list scrolling inside the page and key forms opening inside its rows. Labels 12px, fields 32px, buttons 28px.

**Pattern.** Grouped settings pages inside the Settings sheet. Models: Default Model and Models as value rows, each configured provider a row that opens its page, Add Provider → searchable list → one key field with Save in the title bar. Account: Change Password and Signed-in Browsers as rows, Sign Out red at the bottom. Background updates: main switches and values on the first page, Notifications / Schedules / Webhooks as rows with counts.

**Shared.** `phone-form.tsx`; the sheet became a page stack; data moved to `models-data.ts`, `account-data.ts`, `background-data.ts` with desktop unchanged.

## Add Workspace dialog → folder browser sheet (#42)

**Audit.** Centered dialog, 28px close, 36px fields, 32px stacked buttons, keyboard up on open for a path to type.

**Pattern.** Choose before typing: a large sheet on the machine's folders, a tap goes in, Add in the title bar adds the folder showing (Open when it already is a workspace). Type a Path is the fallback page. Then `useSheetHistory` so the system Back goes Type a Path → folders → closed, and `leave()` so opening the new workspace is not undone by the unwind.

## Start in picker (#45)

**Audit.** A bottom sheet holding the desktop popover: 14px names in 32px rows, 11.5px section label, "Open a folder" leading to desktop UI.

**Pattern.** Picker sheet like Work in and Permissions: 48px rows, folder icon, Body name, check; Add Workspace under a hairline opens the folder sheet; search past six projects with the sheet height held.

**Trap found.** Type a Path inside a sheet opened from the composer submitted the composer (portal events bubble through React). Fix: `stopPropagation()` in the form's submit; a test that fails without it.

## Transcript changes card → sheet (#47)

**Audit.** Desktop card shrunk: 13px names in 28px rows, 27px Review, no line counts; every tap opened the full desktop side panel.

**Pattern.** Phone card ("Changes N" with the turn's `+`/`−`, 48px file rows with their own counts, "N more"); a tap opens a large sheet: the file list, then a file's diff in one wrapped column at 13px. Data through the same turn-mode requests as desktop (`use-turn-diff.ts`), cached per turn; the diff viewer lazy-loaded. Checked with `page.route` fixtures because the demo model writes no files.
