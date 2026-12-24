# Phone adaptation reference

Paths are under `apps/web/src/`. Read the file before using a piece; the comments there are the contract.

## Sizes

| What | Phone value |
| --- | --- |
| Breakpoint | `useMediaQuery('(max-width: 767px)')` (`hooks/use-media-query.ts`); CSS `max-md:` |
| Body text, inputs | `text-body` 17px / 22px (inputs at 17px so iOS never zooms) |
| Secondary line | `text-footnote` 13px; group titles and notes `text-subhead` 15px in `text-muted-foreground` |
| Sheet title | `text-headline` 17px semibold |
| Large page title | `text-large-title` 34px, `font-medium` |
| Row height | at least 48px (`min-h-12`); list rows with a subtitle 56px (`min-h-14`) |
| Hit target | 44px (`PhoneCircleButton` is a 44px target around a 40px circle) |
| Icons in rows | 20px (`size-5`); chevrons 18px `text-faint`, `strokeWidth={1.75}` |
| Hairline | `border-border-subtle`, starts where the text starts, none under the last row |
| Press | `active:bg-foreground/12 active:duration-0` on the whole row |
| Fills | `bg-grouped` behind cards, `bg-card` cards, `bg-control-fill` search fields and off switches |
| Accents | `text-accent-blue` actions and checks; `text-destructive` destructive and Full access; `text-success` / `text-destructive` for `+` / `−` |
| Corners | cards `rounded-(--radius-card)`; continuous corners through `smooth-surface` (hairline) or `smooth-clip` (none), beside the `rounded-*` class (DESIGN.md → Continuous corners) |

## Sheets

- **`PhoneSheet`** (`components/mobile/PhoneSheet.tsx`): the large phone sheet, always ~92% of the screen (there is no size option: every phone sheet is one height); `surface="grouped"` for settings-style pages; `leading` replaces ✕ (put Back there on inner pages); `action` sits at the right of the title (Done, or a `PhoneBarAction`). Swipe down closes it.
- **`BottomSheet`** (`components/common/BottomSheet.tsx`): the picker sheet (grab handle, centered title, optional `header` pinned above the scrolling body, always ~92% on a phone, like `PhoneSheet`, so its rows clear the keyboard and a search never shrinks it; on desktop it fits its rows up to 85%, as before).
- **`useSheetHistory(key, open, onDepth)`** (`hooks/use-sheet-history.ts`): history entries under `key` in `history.state`. `onDepth(0)` means close, `1` the first page, and so on. Returns `pushPage()` (before showing an inner page), `back()` (the Back button), and `leave(then)` (close, unwind, then run `then`). Use a unique key per sheet (`settingsSheet`, `workspaceSheet`, `changesSheet`).
- **Settings sheet pages** (`components/settings/PhoneSettings.tsx`): register a phone section in `PHONE_SECTIONS` as `(props: { subpath: string }) => ReactNode`. Inside it, `usePhoneSheetNav()` (`phone-sheet-nav.ts`) gives `push(subpath, title)` and `back(count)`; `<PhoneBarSlot>` (`PhoneBarSlot.tsx`) puts a `PhoneBarAction` in place of Done. Route on `subpath.split('/')`.

## Rows and fields (`components/mobile/phone-form.tsx`)

| Component | Use |
| --- | --- |
| `PhonePage` | page padding inside a sheet |
| `PhoneGroup` | a white card of rows; `title` above (Subhead), `footer` below (Footnote), `label` as the list name when there is no title |
| `PhoneNavRow` | opens a page: title, subtitle, value, `leading` icon, chevron; `caution` makes the value red |
| `PhoneSwitchRow` | a switch; the whole row toggles (`role="switch"`) |
| `PhoneInfoRow` | read-only title and value |
| `PhoneCheckRow` | one choice of several, check on the chosen one |
| `PhoneButtonRow` | centered blue action, or `tone="destructive"` red |
| `PhoneFieldRow` | labeled field: label at a fixed width, input filling the row |
| `PhoneWideFieldRow` | field with no label (a key to paste); the group title names it |
| `PhoneTimeRow`, `PhoneNumberRow` | time pill; number on the numeric keypad, saved on blur, empty allowed via `emptyLabel` |
| `PhoneCopyRow` | long monospace value (address, secret) with Copy |
| `PhoneSearchField` | search above a long list |
| `PhoneFormNote` | red error (announced) or green success under a card |
| `PhoneBarAction` | blue pill in the title bar; `form="id"` submits that form so the keyboard's Go does the same |
| `PhoneConfirmSheet` | iOS action sheet: question, red action, Cancel apart below |

Controls: `PhoneCircleButton` and `PhoneSwitchTrack` in `components/mobile/phone-controls.tsx`.

## Data hooks already shared with desktop

`components/settings/models-data.ts`, `account-data.ts`, `background-data.ts`; `state/projects-store.ts` (projects and the folder browser); `lib/folder-path.ts` (`tildePath`, `joinPath`, `folderName`). New surfaces follow the same split: a `*-data.ts` hook, the desktop component on it unchanged, a `Phone*` component beside it.

## Phone surfaces already built (copy from these)

| Surface | Files |
| --- | --- |
| Settings sheet and its pages | `components/settings/PhoneSettings.tsx`, `PhoneModels.tsx`, `PhoneAccount.tsx`, `PhoneBackground.tsx` |
| Add Workspace (folder browser, Type a Path) | `components/projects/NewWorkspaceSheet.tsx` |
| Composer `+` sheet with inner pages | `components/composer/ContextSheet.tsx` |
| Picker sheets | `components/composer/ApprovalModePicker.tsx`, `WorktreeChoice.tsx`; Start in in `PhoneProjectSheet.tsx` |
| Transcript card → sheet → diff | `components/chat/PhoneFilesChangedCard.tsx`, `PhoneChangesSheet.tsx`, `PhoneDiffView.tsx`, `hooks/use-turn-diff.ts` |

Some of these arrive with open PRs; check `git log origin/main` before importing one.

## Test scaffolding

```tsx
const realMatchMedia = window.matchMedia
beforeEach(() => {
  window.matchMedia = ((query: string) =>
    ({ matches: query === '(max-width: 767px)', media: query,
       addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList) as typeof matchMedia
  window.history.pushState(null, '', 'http://localhost:3000/')   // happy-dom starts at about:blank
  globalThis.fetch = (async (input, init) => { /* answer by `${method} ${pathname}`, record calls */ }) as typeof fetch
})
afterEach(async () => {
  cleanup()
  window.matchMedia = realMatchMedia
  await new Promise((resolve) => setTimeout(resolve, 20))           // let history.go land
})

/** The browser's Back: happy-dom's history.back() neither moves nor fires popstate. */
function systemBackTo(state: Record<string, unknown> | null) {
  act(() => {
    window.history.replaceState(state, '', window.location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  })
}
```

Components that use `useServerEvents` need `<EventsContext.Provider value={{ subscribe: () => () => {} }}>`; ones that use `useChat` need a `ChatContext.Provider` with the fields they read.

## PR template

```markdown
<One paragraph: what the phone now does, and what it no longer does.>

Based on `<sha>` (main after #NN). <N> commit(s). `bun run check` passes: server <n> tests, web <n> (<k> new). No new lint warnings.

## Why
On an iPhone, <measured problems with numbers: text px, row px, page px, what a tap opened>.

## What changed
<Per surface: rows, pages, what each tap does, history, keyboard. Bold lead-ins, short bullets.>
<Shared pieces added or moved. "Desktop is unchanged.">

## Bug fixed (if any)
<Cause, fix, which other places were checked.>

## Checked
On an iPhone 14 viewport in Playwright, light and dark: <the steps walked>. <History depth / errors observed.>

## Tests
`<File>.test.tsx` is new (<n> cases): <one line each>. No existing test or assertion changed.
```
