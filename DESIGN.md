---
name: Agent Desk
description: A quiet, ordered coding workbench — one flat tray holding crisp white vessels, set in Google Sans.
colors:
  ink: "#0a0a0c"
  slate-secondary: "#3f3f46"
  muted-stone: "#66666d"
  tray: "#fafafa"
  vessel: "#ffffff"
  secondary-fill: "#f0f0f1"
  muted-fill: "#f2f2f3"
  code-well: "#f5f5f6"
  message-bubble: "#f1f1f2"
  hover-wash: "rgb(10 10 12 / 0.045)"
  active-wash: "rgb(10 10 12 / 0.07)"
  hairline-subtle: "rgb(10 10 12 / 0.06)"
  hairline: "rgb(10 10 12 / 0.085)"
  hairline-strong: "rgb(10 10 12 / 0.14)"
  input-stroke: "rgb(10 10 12 / 0.12)"
  signal-blue: "#2563eb"
  signal-blue-wash: "#eff6ff"
  selection-tint: "#dbeafe"
  vermilion-delete: "#d4402b"
  vermilion-wash: "#fef2f2"
  ready-green: "#16a34a"
  ready-green-wash: "#f0fdf4"
  approval-amber: "#d97706"
  approval-amber-wash: "#fffbeb"
typography:
  headline:
    fontFamily: "'Google Sans Flex Variable', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', ui-sans-serif, sans-serif"
    fontSize: "20px"
    fontWeight: 650
    lineHeight: 1.4
    letterSpacing: "-0.01em"
  title:
    fontFamily: "'Google Sans Flex Variable', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', ui-sans-serif, sans-serif"
    fontSize: "14px"
    fontWeight: 650
    lineHeight: 1.43
  prose:
    fontFamily: "'Google Sans Flex Variable', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', ui-sans-serif, sans-serif"
    fontSize: "15px"
    fontWeight: 450
    lineHeight: 1.65
  ui:
    fontFamily: "'Google Sans Flex Variable', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', ui-sans-serif, sans-serif"
    fontSize: "14px"
    fontWeight: 450
    lineHeight: "20px"
  compact:
    fontFamily: "'Google Sans Flex Variable', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', ui-sans-serif, sans-serif"
    fontSize: "13px"
    fontWeight: 450
    lineHeight: "18px"
  meta:
    fontFamily: "'Google Sans Flex Variable', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', ui-sans-serif, sans-serif"
    fontSize: "12px"
    fontWeight: 450
    lineHeight: "16px"
  label:
    fontFamily: "'Google Sans Flex Variable', 'PingFang SC', 'Hiragino Sans GB', 'Microsoft YaHei', ui-sans-serif, sans-serif"
    fontSize: "12px"
    fontWeight: 550
    lineHeight: "16px"
  mono:
    fontFamily: "'Google Sans Code Variable', ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "13px"
    fontWeight: 450
    lineHeight: 1.55
rounded:
  row: "10px"
  input: "10px"
  surface: "12px"
  block: "12px"
  card: "16px"
  popover: "16px"
  popover-item: "10px"
  composer: "24px"
  dialog: "20px"
  sheet: "28px"
  card-phone: "20px"
  sheet-phone: "36px"
  control: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "36px"
components:
  button-primary:
    backgroundColor: "{colors.ink}"
    textColor: "{colors.vessel}"
    typography: "{typography.ui}"
    rounded: "{rounded.row}"
    padding: "0 10px"
    height: "32px"
  button-outline:
    backgroundColor: "{colors.vessel}"
    textColor: "{colors.ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.row}"
    padding: "0 10px"
    height: "28px"
  button-destructive:
    backgroundColor: "{colors.vessel}"
    textColor: "{colors.vermilion-delete}"
    typography: "{typography.ui}"
    rounded: "{rounded.row}"
    padding: "0 10px"
    height: "28px"
  icon-button:
    backgroundColor: "transparent"
    textColor: "{colors.muted-stone}"
    rounded: "{rounded.control}"
    size: "28px"
  panel-tab:
    backgroundColor: "transparent"
    textColor: "{colors.muted-stone}"
    typography: "{typography.ui}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "30px"
  panel-tab-active:
    backgroundColor: "{colors.active-wash}"
    textColor: "{colors.ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.control}"
    padding: "0 12px"
    height: "30px"
  nav-item:
    backgroundColor: "transparent"
    textColor: "{colors.ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.row}"
    padding: "0 10px"
    height: "32px"
  nav-item-active:
    backgroundColor: "{colors.active-wash}"
    textColor: "{colors.ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.row}"
    padding: "0 10px"
    height: "32px"
  tray-vessel-button:
    backgroundColor: "{colors.vessel}"
    textColor: "{colors.ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.row}"
    padding: "0 10px"
    height: "34px"
  composer-box:
    backgroundColor: "{colors.vessel}"
    textColor: "{colors.ink}"
    typography: "{typography.prose}"
    rounded: "{rounded.composer}"
    padding: "0"
---

# Design System: Agent Desk

## Overview

**Creative North Star: "The Quiet Workbench — a tray and its vessels"**

Agent Desk is a browser-accessible workspace for running coding agents on your machine. Developers spend long sessions reading Markdown replies, shell output, diffs, and tool traces, so the chrome stays quiet and the content stays steady.

The structure is one idea: **a flat tray, and white vessels resting on it.** The tray (`#fafafa`) is the whole window — the sidebar sits directly on it with no border and no recess. Everything you work _in_ is a crisp white vessel on the tray: the conversation, the side panel, settings content, and, inside the sidebar, the few controls that deserve a container (New Chat, the terminal switcher, the device footer). Hierarchy comes from "lifted onto the tray", never from "carved into it".

The feel is **stable and ordered** rather than airy: near-black ink (`#0a0a0c`), a steady `450` body weight, controls at `14px` so their boxes feel filled rather than padded out, and clear weight steps (`450 → 550 → 650`) for emphasis. Color stays earned: Signal Blue, Vermilion, Ready Green, and Approval Amber only appear when they mean something.

**The principle this system is built on: "Every thing gets its room, and its neighbours."**

A thing should sit tight where it belongs — its own rows, its own edges — and still keep a clear distance from what is next to it. When that balance tips one way, the interface stops feeling grounded:

- **Too much room** and everything floats: pickers hover above boxes, chips drift under them, panels look like they were dropped on the page. Nothing belongs to anything, so nothing looks stable. This is the common failure — "airy" reads as unsure.
- **Too little room** and things stop being objects: rows merge into a block, controls crowd their own edges, the eye can no longer count what is there. This reads as cramped and cheap, not dense.
- **The balance** is a settled feeling: the frame around a row is exactly the frame it needs (three pixels, not twelve); the row is tight to its own text; and the space between two things is bigger than the space inside either of them. A control looks like an object with a place, not a label that happens to be near something.

Practical tells, in order of how much they matter:

1. **Inside a vessel, rows are tight; between vessels, gaps are generous.** The gap between two objects is always larger than the padding inside either one. If they are equal, the boundary disappears and everything floats.
2. **Compact is smaller padding, not smaller type.** Trim the box before the text; the text is what makes the box look filled.
3. **A single line is a line, not a block.** A row of context gets 2px, not 12px. A block's padding on a line's content is the most common way a UI starts to float.
4. **Nothing is repeated to fill space.** No second border that holds nothing, no placeholder text standing in for structure. A tinted surface earns its place by owning what is inside it: the composer's tab holds the context line.

**Key Characteristics:**

- **Tray + vessels:** `#fafafa` tray, `#ffffff` vessels with a `1px` hairline and `12px` corners; the sidebar shares the tray.
- **One ink, one alpha ladder:** every neutral border, hover, and active wash is `rgb(10 10 12 / α)`, so surfaces stay in tune on tray and vessel alike.
- **Google Sans Flex + Google Sans Code:** one family voice for UI and code, slightly condensed (`94%` width) for density on desktop and full width on phones; Chinese falls back to PingFang SC at the same weights.
- **Two radius families:** small controls are pills; containers step `12 → 16 → 20`.
- **Lift only what floats in the flow:** in-flow cards (tool confirmation, files changed, error strips) and the composer carry a faint, tight shadow; layout surfaces stay flat.

## Colors

Pure, slightly cool neutrals carry the structure; four semantic hues mark links, danger, success, and pending human gates.

### Primary

- **Ink** (`#0a0a0c`): Primary text, primary buttons (Send, Approve, Save), brand mark fill. Also the base of every alpha neutral below.
- **Signal Blue** (`#2563eb`): Markdown links, working-session pulse dots, focus rings, and paired-device identity tint (`#eff6ff` wash).
- **Selection Tint** (`#dbeafe`): Text selection across transcripts and code.

### Secondary

- **Vermilion Delete** (`#d4402b`): Destructive actions (Unpair, Revoke, Remove key, Delete chat), failed tool traces, removed diff lines (`#fef2f2` wash). Text on a solid Vermilion fill uses `--destructive-foreground` (white; the dark ink in dark mode, where white on `#f26b55` is only 3.0:1).
- **Ready Green** (`#16a34a`): Online/configured dots and added diff lines (`#f0fdf4` wash).
- **Approval Amber** (`#d97706`): Pending tool-approval dots, the offline/warning icon, and admin verification badges (`#fffbeb` wash). Text on that wash uses **Amber Strong** (`#b45309`, `--warning-strong`): `#d97706` on `#fffbeb` is 3.07:1, and `#b45309` is 4.84:1, so a 15px warning sentence stays readable.

### Neutral

- **Tray** (`#fafafa`): The window itself — behind the sidebar and around every vessel. Token `--shell` (`bg-shell`); `--sidebar` is the same value.
- **Vessel** (`#ffffff`): Conversation and side-panel surfaces, settings content, cards, composer, popovers, dialogs, inputs. Tokens `--background`, `--card`, `--popover`.
- **Secondary Fill** (`#f0f0f1`): Filled small controls inside vessels (e.g. Composer `+`; in dark mode the `+` takes Control Fill, since Secondary Fill is nearly the composer's own fill there).
- **Composer** (`#ffffff`, `--composer`, `bg-composer`) and **Composer Tab** (`#fafafa`, `--composer-tab`, `bg-composer-tab`): the desktop composer's card and the tab behind it (the phone composer is glass, below). In light mode they equal the vessel and the tray. In dark mode both step *up* from the vessel (`#161618`): the card `#2a2a2d`, the tab `#212124`, so the composer reads as lifted, layered by lightness like the rest of the dark theme, rather than sinking to the vessel or the darker tray.
- **Composer Glass** (`rgb(238 238 240 / 0.7)`, dark `rgb(36 36 39 / 0.66)`; `--composer-glass`, edge `--composer-glass-edge`): the phone composer's fill, over a `24px` blur (`.phone-composer-glass`). Nothing else uses it.
- **Send Blue** (`#1d9bf0`, light and dark; `--send`, `bg-send`): X's blue, for the phone composer's send / stop circle only. White on it is 3.0:1, enough for the arrow and not for text. With nothing to send it is the same blue at half.
- **Muted Fill** (`#f2f2f3`): Inline code pills, segmented-tab tracks, and muted callouts.
- **Code Well** (`#f5f5f6`): Fenced code blocks and tool output panels, recessed slightly inside a white vessel. Token `--surface-subtle`.
- **Message Bubble** (`#f1f1f2`): Right-aligned user prompt.
- **Hover Wash / Active Wash** (`ink / 0.045`, `ink / 0.07`): Hover and selected states on both tray and vessel — sidebar active row, active panel tab, pressed icon buttons. Tokens `--surface-hover`, `--surface-active`, `--sidebar-accent`.
- **Slate Secondary** (`#3f3f46`): Secondary control labels and icons at rest.
- **Muted Stone** (`#66666d`): Timestamps, section labels, placeholders, hints. Holds ≥4.6:1 on white, tray, bubble, and the active-row wash.
- **Hairlines** (`ink / 0.06`, `0.085`, `0.14`): `--border-subtle` for dividers inside a vessel and tray-vessel button edges, `--border` for vessel and card edges, `--border-strong` for outlines that must read at a glance (focused composer, outline buttons). Three role hairlines sit beside them for edges of things that float or sit on another surface: `--hairline-popover` (`0.1`: menus, dialogs, hover cards), `--hairline-composer` (`0.08`: the desktop composer's card at rest and its tab, image tiles), `--hairline-composer-card` (`0.07`: kept for a composer card nested in a tinted frame; none is today). Each has a dark and a Strong-contrast value, like the others; a component never writes the alpha (`ring-ink/8`) itself.
- **Grouped** (`#f7f7f7`, `--grouped`, `bg-grouped`): the phone stack pages' background, a step under the tray, behind grouped rows.
- **Control Fill** (`ink / 0.08`, `--control-fill`): filled pills and circles — Pair, the avatar's inner circle, the idle composer circles, a switch that is off.
- **Faint** (`ink / 0.28`, `--faint`): decorative glyphs only — leading row icons, chevrons, the idle status dot. About `1.9:1`, like iOS's tertiary label; never text, and never the only mark on a control (those use Muted Stone).
- **Offline** (`#d13361`, `--status-offline`): the dot beside an offline host.

### Dark

Every color above has a dark value in the `.dark` block of `index.css`, so dark mode is one class on `<html>`. **The theme is in-app: Settings → Appearance → Theme (System / Light / Dark).** People can switch it by hand at any time, without going to their OS; System, the default, follows the OS appearance. This is a deliberate departure from HIG `dark-mode.md › Best practices` (which, for native apps, discourages an app-level appearance setting): a desk is often open beside other work, and a direct switch is quicker. An inline script in `index.html` applies the saved choice (or `prefers-color-scheme`) before the first paint, so nothing flashes; `followDisplayPrefs` in `main.tsx` keeps `<html>` in step with the setting and the OS while the page is open, and repoints the `theme-color` metas when the theme is pinned. `<meta name="color-scheme">` and two `theme-color` metas (`#fafafa` / `#0c0c0e`) let the browser chrome match, and the boot card has its own dark rules. Renderers that take colors as options read `useColorScheme()`: the terminal switches to a dark palette in place, and the diff viewer's `themeType` follows it; code blocks switch through `dark:` on Shiki's variables. Kept the same in both themes on purpose: switch thumbs (white), the image lightbox (black), scrims (black, `50%` behind dialogs in dark), the GitLab mark, and file-type icon colors (each at least `3.2:1` on the dark surfaces). Layers read by lightness, as on iOS: tray `#0c0c0e` (and Grouped), vessel `#161618`, fills inside it (`#1c1c1f`–`#252528`), popovers `#1e1e21`. The ink flips to `rgb(237 237 239 / α)` with slightly higher alphas, text is `#ededef`, Muted Stone is `#9d9da6` (≥5.4:1 on every dark surface), and the primary button inverts (`#ededef` fill, `#0c0c0e` label). Signal Blue `#5b93f7`, Vermilion `#f26b55`, Ready Green `#4cc477`, Approval Amber `#f2a33a`. Shadows stay in the tokens but carry little; the surface step and the hairline do the lifting.

### Named Rules

**The Earned Chroma Rule.** No decorative hues on peer controls. Every chromatic pixel is a link/active signal (Signal Blue), a destructive/error state (Vermilion), a ready/added state (Ready Green), or a pending human gate (Approval Amber).

**The Room And Neighbour Rule.** Every element is tight inside its own container and clearly separated from its neighbours: the padding inside a vessel is small, the gap between vessels is larger, and nothing sits loose without an owner. It is the difference between "settled" and "floating"; see Overview for the reasoning.

**The One Ink Rule.** Neutrals that sit over more than one surface (borders, hover, active, separators) are alpha steps of the ink `rgb(10 10 12)`, routed through `--surface-hover`, `--surface-active`, `--border-subtle`, `--border`, `--border-strong`. Never scatter ad-hoc `bg-black/[0.035]` utilities.

## Typography

**UI / Body Font** (Settings → Appearance → Font can pin Google Sans, Inter, or the system font on every screen): Google Sans Flex (self-hosted variable, `@fontsource-variable/google-sans-flex/wdth.css`: width + weight axes), falling back to `PingFang SC` / `Hiragino Sans GB` / `Microsoft YaHei` for Chinese. Below `768px` the app uses the system font instead — SF Pro and SF Mono on Apple devices (Roboto on Android), PingFang SC for Chinese — because the iOS text styles are drawn for it; the webfonts are then never requested. The stacks are `--family-ui` / `--family-code` in `:root`, switched by a media query.
**Code Font:** Google Sans Code (self-hosted variable, `@fontsource-variable/google-sans-code/wght.css`); SF Mono on phones and with the System font. The terminal is apart: xterm measures its own cell, so it names Menlo first (`TERMINAL_FONT`).
**Inter (a choice, never the default):** `html[data-font='inter']` sets the UI in Inter and keeps Google Sans Code for code. Its `@font-face` rules are ours (`src/inter.css`, files from `@fontsource-variable/inter`) for one line, `size-adjust: 93%`: Inter has no width axis and a taller x-height (`0.546em` against `0.510em`), so at the same size it ran about 9% wider than Google Sans at `94%`. At `93%` x-height and width both land within about 1%, so the type scale and every row stay as they are. `calt` is off, because Inter draws `->` as an arrow and `1920x1080` with a multiplication sign, and text here is often code.

All are OFL. The browser fetches a family only when the page is set in it. `body` sets `font-synthesis-weight: none`, so a missing weight never renders as smeared fake bold.

**Character:** Stable, ordered, and a little condensed. On desktop the whole UI runs at `font-stretch: 94%` (`--stretch-ui`, set on `html`; phones use `100%`, see Mobile), which lets controls use `14px` without getting wider than the old `13px` system type; headings return to `100%` width (`font-stretch-normal`) so they read as a different voice, not just a bigger size. Weight is a steady `450` for running text on desktop — never thinner — so long reading feels grounded. Phones step the whole ladder down to `400` (see Weight & CJK).

### Hierarchy

- **Headline** (`650`, `20px`, `1.4`, `-0.01em`, `100%` width): Page titles (`General`, `Plugins`); dialog titles use the same voice at `18px`.
- **Title** (`650`, `14px`, `20px`): Group titles above settings cards, card titles, Markdown `h3`.
- **Prose** (`450`, `15px`, `1.65` on desktop; Body `17px`, `1.5`, at `400` on phones): Assistant Markdown, user bubbles, and the composer textarea. The conversation reads and is written at one size.
- **Input** (`16px` on phones and touch screens, the role's own size on desktop): Text typed into form fields — `Input`, `Textarea`, search fields, inline rename. The composer is Prose, not Input.
- **UI** (`450`, `14px`, `20px`): Every control that holds a label — sidebar rows and nav items, buttons, menu rows, tabs, inputs, settings row labels (`550` there, so each row has a clear head). This is also the `body` default.
- **Compact** (`450`, `13px`, `18px`): Dense content only — tool-trace lines, file trees, change lists, files-changed rows, error strips — the composer context line (project and branch, in a new chat and in a thread; `13px` on every screen), and the desktop composer toolbar labels (on phones these step up to `14px`).
- **Meta** (`450`, `12px`, `16px`): Hints under settings rows, timestamps, captions, footers.
- **Label** (`550`, `12px`, `16px`, muted; `450` in the desktop sidebar): Sidebar group headings (`Today`). Distinctly smaller than the rows below it. The `Chats` heading is the exception: `14px` on desktop and `15px` below `768px`, muted, so it reads as the list's title rather than one of its groups.
- **Mono** (`450`, `13px` / `12px` in small blocks, `1.55`): Code, shell commands, branches, paths, pairing codes. The composer context branch is mono at this size (`13px`), with the project name, on every screen. A project's path in Settings is `14px` mono, with the row label; other paths stay the small mono size.

Form controls (`button`, `input`, `select`, `optgroup`, `textarea`, and the file picker button) set the family, `--font-weight-normal`, the UI size (`14px`), and `--stretch-ui` themselves in `index.css`. Preflight's `font: inherit` does not reliably apply the variable font's width axis or the 450 weight, so a control that only inherited body type looked lighter than neighboring UI text. A `text-*` or `font-*` utility still overrides. The composer textarea is Prose (`15px`), not this UI size.

### Line breaks

- **Titles are balanced.** Every `h1`–`h4`, dialog titles and Markdown headings included, has `text-wrap: balance`, so a title on two lines breaks into even ones. The heading a reply is still writing is the exception: it fills its lines as it goes and is balanced once the next block starts.
- **Hints and descriptions** (settings hints and footers, dialog descriptions) are `text-pretty`, so the last word is not left on a line of its own.
- **Reply paragraphs keep plain wrapping.** `pretty` cannot run while a reply streams without moving words already read, and switching it on at the end would move them once more.

### Tailwind classes

The roles map onto Tailwind's built-in steps so `cn` can merge them (it does not know custom `text-*` names and would drop them next to a color class):

| Role | Classes |
|---|---|
| Headline | `text-xl font-semibold tracking-[-0.01em] font-stretch-normal` |
| Title | `text-sm font-semibold` |
| Prose | `text-[15px] leading-[24px]` (or the `.markdown` block) |
| Input | `text-base md:text-[13px]` (or the desktop role's size after `md:`) |
| UI | `text-sm` (14 / 20) |
| Compact | `text-[13px]` |
| Meta | `text-xs` (12 / 16) |
| Label | `text-xs font-medium text-muted-foreground` |

### Mobile

Phones are read closer and at arm's length in one hand; desktop sizes that feel filled at a desk feel cramped there. Below `768px` everything follows the iOS text styles (see **Phone text styles**), the conversation included: Markdown and bubbles are Body (`17px`) with a reading leading of `1.5`, and the phone composer types at Body too. Desktop stays as it is — macOS body text is `13pt`, and our `14px` / `15px` already sit above it.

| Role | Desktop | Phone (`< 768px`) |
|---|---|---|
| Input (form fields) | `13px`–`14px` | `16px` |
| Prose (Markdown, bubbles, composer message) | `15px` / `24px` (Markdown `1.65`); tables `14px` | Body `17px` / `1.5`; tables `15px` |
| Sidebar primary labels | `14px` | `15px` |
| UI, Compact, Meta, Label, Mono | unchanged | unchanged, except those sidebar labels |

- **iOS focus zoom:** under `16px`, iOS Safari zooms the page into the focused field and leaves it zoomed. `index.html` adds `maximum-scale=1` to the viewport on iOS only, which stops that zoom while iOS still allows pinch zoom (it ignores the cap for gestures); Android would honour the cap, so it is not set there. That is what lets the composer type at `15px`.
- **Form fields stay `16px` on phones:** components write `text-base md:text-[…]`, and an unlayered rule in `index.css` sets every `input`, `textarea` (except the composer's), `select`, and `contenteditable` to `16px` below `768px` or on coarse pointers, so a field that forgets still reads well. That rule sits above the `14px` form-control default.
- **Sidebar primary labels** (session titles, nav rows, project names, New Chat, the terminal switcher, and the account row) are `15px` below `768px`. Desktop stays `14px` / `450`.
- **Compact, Meta, and Mono stay small** on purpose: phone columns are narrow, and bigger tool traces, file trees, and code wrap more and read worse.
- **Composer context** (project name and branch, in a new chat and in a thread) is compact `13px` below `768px`, the same size as on desktop.
- The rest of UI (`14px`) moving to `15px` on phones is still pending a pass on row heights and touch targets on real devices.

#### Phone text styles

Phone surfaces use one scale: Apple's iOS text styles at the default (Large) size (`typography.md › Specifications`), as `--text-*` tokens in `index.css`. Phone-only components write them directly (`text-body`); shared components switch below `768px` with `max-md:text-*`. Weight comes from the phone ladder (`400` / `500` / `600`). The styles are registered with `cn` in `lib/utils.ts`, so `text-body text-muted-foreground` keeps both — import `cn` from `@/lib/utils`, not from `cn` directly.

| Style | Size / leading | Used for |
|---|---|---|
| `text-large-title` | `34` / `41` | The session list's workspace title (`font-medium`) |
| `text-title-1` · `-2` · `-3` | `28/34` · `22/28` · `20/25` | Reserved |
| `text-headline` | `17` / `22`, semibold | App bar titles (chat, Code review, Plugins, the side panel's Tools), bottom-sheet titles |
| `text-body` | `17` / `22` | Rows: hosts, workspaces, sessions, Customize, the model / permissions / `+` sheets, menu items; search fields; the approval card's Deny and Approve; the conversation's Markdown and bubbles (with a `1.5` leading); the phone composer's message and its stand-in |
| `text-callout` | `16` / `21` | Reserved |
| `text-subhead` | `15` / `20` | Section labels and group headers (Workspaces, Settled, Grouping, a sheet's sections), row values, empty states, the composer's permission and model pickers |
| `text-footnote` | `13` / `18` | Row subtitles and hints, option descriptions, menu labels, inline errors |
| `text-caption-1` · `-2` | `12/16` · `11/13` | Reserved |

- **The conversation is on this scale too.** Markdown and bubbles are Body with a `1.5` leading (`25.5px`; Body's own `22px` is set for UI rows and is tight for long replies), Markdown tables are Subhead, and inline code is `0.86em` of the text. Code blocks, trace lines, and tool cards stay Compact or Mono (`13px`): on a narrow column, bigger code wraps more and reads worse.
- **One section-label style.** Every list or sheet section on a phone is Subhead in Muted Stone, `400` — not `11.5px` labels in sheets and `17px` group headers in lists.
- **Selection is a check, not weight.** A chosen row in a sheet keeps the body weight and shows a check; only the warning option (Full access) colors its title and icon red, and its description stays Muted Stone.

### Weight & CJK

The ladder lives in `index.css` as Tailwind's own weight tokens, so `font-normal` / `font-medium` / `font-semibold` and `.markdown` all follow it. On desktop each step is `+50` on Google's `250/350/450/550/650`. Below `768px` the whole ladder steps down `50` to `300/400/500/600/700`, the way iOS sets body text: phone sizes are already larger, and `450` read heavy there. The numbers are `--weight-*` in `:root` (switched by a media query) and `--font-weight-*` point at them, because `@theme inline` would otherwise write the numbers straight into the utilities:

| Token | Value | Google Sans Flex | PingFang SC |
|---|---|---|---|
| `--font-weight-light` | `350` | 350 | Light |
| `--font-weight-normal` | `450` (body default) · phones `400` | 450 · 400 | Medium · Regular |
| `--font-weight-medium` | `550` · phones `500` | 550 · 500 | Semibold · Medium |
| `--font-weight-semibold` | `650` · phones `600` | 650 · 600 | Semibold · Semibold |
| `--font-weight-bold` | `750` | 750 | Semibold |

- Roles in use: `450` (text), `550` (row heads, active rows, labels), `650` (titles, headlines, `strong`); one step lighter each on phones.
- `index.html`'s boot-screen styles apply only while the boot card is on screen (`body:has(> #root > .boot)`). They are unlayered, so on `body` itself they used to beat `@layer base` and left inherited text at `400` and `100%` width beside `450` / `94%` controls.
- PingFang only has Light, Regular, Medium and Semibold; measured in Chromium, `450` renders Medium and `550` and up render Semibold, so every step lands on a real face. Never write a raw weight number in a component — use the tokens.
- The family name is `'Google Sans Flex Variable'` on purpose: it is fontsource's name for the variable webfont (its internal name is `Google Sans Flex 18pt`), kept apart from a locally installed static `Google Sans Flex`, which has no width axis. The static name follows it in the stack as a fallback.

### Named Rules

**The Whole Pixel Rule.** A size is one of the steps above, in whole pixels: `12` Meta, `13` Compact, `14` UI, `15` Prose. No `11.5px` or `12.5px` in between: half a pixel does not read as a level, it only makes two labels look slightly off. `11px` is only for badges, an avatar's initial, key hints, and a path in a tooltip. `typography.test.ts` checks it.

**The Filled Control Rule.** A control's label should fill its box. When a control looks empty, raise its text to the `ui` step before adding padding; when a control looks crowded, trim padding before shrinking text.

**The Tabular Time Rule.** Every relative timestamp (`57m`), elapsed counter (`12s`), and count (`156 models`) uses `tabular-nums`. Rows that show an age reserve room for it (session rows keep `48px` on the right) rather than letting the age overlap the title.

**The Monospace Discipline Rule.** Monospace is for code, commands, branches, paths, and verification codes — never a costume for ordinary labels.

## Layout

The window is the tray (`100dvh`, `overflow-hidden`, `bg-shell`):

- **Sidebar (`272px`, on the tray):** No border, no fill of its own. From top: brand header, the terminal switcher (on a hub) and **New Chat** as white tray-vessel buttons, Code review / Plugins nav rows, the recency-grouped chat list (Today, Last 7 Days, Last 30 Days, Older), and the device footer as a white tray-vessel button. `⌘B` collapses it. Below `768px` the desktop sidebar is not shown. After sign-in the phone opens **Remote Control** (the host list). Opening a host pushes that host's workspaces page. See **Phone**.
- **Main vessel:** two columns, like Settings — the sidebar on the tray, and beside it one white **main vessel** (`1px` `--border`, `12px` corners, `8px` from the window's top, bottom and right edges, and from the left when the sidebar is collapsed). Everything else lives inside it: the conversation with its `48px` header row (conversation title, side-panel toggle), and the side panel when it is open. Opening or closing the panel never moves the vessel's edges, so nothing around it shifts. Code review and Plugins render in the conversation's place.
  - **Active Thread:** reading column `760px` of content (`max-w-chat`: `--container-chat: 792px` with `16px` side padding; about 50 CJK characters a line at `15px`). Wider than a book's measure on purpose: a coding chat is full of code, paths and tables, and a wider column shows more of the conversation at once. In px, like every other size, so it keeps step with the px type; `28px` between turns, composer docked at the bottom of the vessel on the same edges as the messages.
  - **Empty New Chat:** on desktop the composer already sits where a thread docks it, at the bottom of the vessel in the same `760px` column, so the first message does not move it. The space above holds one question in the middle, set `12vh` low so it sits nearer the composer: "What should we work on in **project**?" (`24px`, `450`, `100%` width, the project at `550` with its path on hover; "What should we work on?" with no project). It is text only; the project is switched on the composer's tab. Phones show no question and center the composer, lifted `10vh` to clear the keyboard.
- **Side panel:** inside the main vessel, to the right of the conversation; its `48px` tab row lines up with the conversation's header row. A `1px` hairline separates the two and doubles as the resize handle (`8px` hit area; darker on hover, Signal Blue while dragging).
- **Settings:** a dialog over the page it was opened from (see **Settings**), not a page of its own; the chat, review, or host list stays behind it, dimmed.
- **Below `768px`:** the phone is a stack of pages, described under **Phone**. It opens on the workspaces of the device last picked; the device picker beside the account avatar changes it (**Phone → Devices**). The chat page has the phone bar described under **Phone → Chat**. The side panel covers the screen. Settings is a sheet over the page (see **Phone → Settings**). Desktop layout is unchanged.

## Elevation & Depth

**Flat layout, lifted flow.** Layout surfaces — tray, sidebar, main vessel, settings cards, code blocks — never carry shadows; they separate by the tray/vessel step and hairlines. Things that sit _in the conversation flow_ and things that float above content get a soft lift.

### Shadow Vocabulary

Tokens in `apps/web/src/index.css`, used as `shadow-(--shadow-card)`:

- **Card Lift** (`--shadow-card`: `0 1px 2px rgb(10 10 12 / 0.04), 0 4px 12px -6px rgb(10 10 12 / 0.08)`): In-flow cards in the conversation — tool confirmation, files changed, error strips. Paired with a `1px` `--border`; the shadow is tight (negative spread) so it reads as lift, never as a glow.
- **Composer Lift** (`--shadow-composer`: `0 2px 6px -1px rgb(10 10 12 / 0.05), 0 12px 28px -10px rgb(10 10 12 / 0.12)`): The desktop composer's white card, with a `--hairline-composer` ring that sharpens to `--border-strong` on focus. It is heavier than Card Lift because a white card on the white vessel needs the lift to read as its own object. The tab behind it is flat.
- **Floating Control** (`--shadow-float`: `0 1px 2px rgb(10 10 12 / 0.06)`): Tray-vessel buttons in the sidebar, scroll-to-bottom pill, switch thumb.
- **Popover & Menu** (`--shadow-popover`: `0 8px 24px -4px rgb(10 10 12 / 0.08), 0 2px 6px -1px rgb(10 10 12 / 0.04)`): Menus, hover cards, the slash menu — always with a `1px` ring.
- **Picker** (`--shadow-picker`: `0 10px 30px -6px rgb(10 10 12 / 0.12), 0 2px 8px -2px rgb(10 10 12 / 0.05)`): The project and model pickers, popovers that hold a list.
- **Modal & Toast** (`--shadow-modal`: `0 16px 40px -8px rgb(10 10 12 / 0.14)`): Dialogs and the status toast. Bottom sheets carry no shadow; they sit on a scrim.
- **Subtle** (`--shadow-subtle`: `0 1px 2px rgb(10 10 12 / 0.04)`): A centered card on the tray — sign-in, host offline, pairing.
- **In dark mode** every shadow token switches to black at higher alphas (see Colors → Dark); a shadow carries little there, and the lighter surface and the hairline do the lifting. Never write a shadow color into a component — use a token.

### Named Rules

**The Lift-Only-The-Flow Rule.** A shadow is allowed only on something that floats above content or sits inside the conversation flow. Never on layout vessels, settings cards, code blocks, or the sidebar.

## Shapes

Two families, never mixed on one element:

- **Small controls → pill (`9999px`):** icon buttons (every `icon*` Button size), panel tabs and their close buttons, segmented tabs and their tracks, chips and badges, Composer toolbar controls, starter chips, switches.
- **Text action buttons → `10px`:** Approve / Deny, Save, Check, New server, Revoke, Unpair, dialog buttons — anything whose label is a verb stays a rounded rectangle (trial decision; revisit after living with pills on small controls).
- **Rows → `10px`:** sidebar rows, nav items, tray-vessel buttons, settings nav rows, menu rows.
- **Containers step up by size:** `12px` layout vessels, code blocks, tables, error strips · `16px` in-flow cards, settings cards, popovers (with `6px` padding, so their `10px` rows stay concentric) · `20px` dialogs · `24px` composer. Phones round two of them more: `20px` cards, `36px` sheets.

### Radius Tokens (must use)

Written as `rounded-(--token)` so `cn` can still merge overrides. Defined in `apps/web/src/index.css`:

- **`--radius-control` (`9999px`):** small controls.
- **`--radius-input` (`10px`):** every text field — `Input`, `Textarea`, `InputGroup`, native `select`, inline rename.
- **`--radius-surface` (`12px`):** layout vessels (conversation, side panel, settings content).
- **`--radius-block` (`12px`):** fenced code blocks, Markdown tables, error strips.
- **`--radius-card` (`16px`, `20px` below 768px):** in-flow cards and settings cards.
- **`--radius-popover` (`16px`) / `--radius-popover-item` (`10px`):** every floating surface and the rows inside it.
- **`--radius-composer` (`24px`):** the chat Composer box and the slash menu over it. Concentric with the box's `24px` circles, `12px` in (12 + 12), and the same as the open phone composer.
- **`--radius-dialog` (`20px`):** modal dialogs.
- **`--radius-sheet` (`28px`, `36px` below 768px):** the top corners of every bottom sheet (`Sheet`).
- Tailwind's named steps follow the same scale: `rounded-lg` `10px`, `rounded-xl` `16px`, `rounded-2xl` `20px` (`rounded-md` `8px` and `rounded-sm` `6px` remain for tiny inner chips).
- **Exceptions:** tooltips stay `8px` (labels, not panels).

### Continuous corners

The composers, the phone sheets, and every `--radius-card` card have continuous corners: Lisse's curve at Apple's smoothing (`0.65`), as pure CSS in `smooth-corners.css`. Everything else keeps `border-radius`.

- **Lisse draws the curve, the browser sizes it.** `scripts/smooth-corners.ts` takes the corner from `@lisse/core` (a dev dependency) and writes it as `clip-path: shape()`, every point a multiple of `--smooth-r` from its own corner. The outline resolves in the same layout as the box, so a new line can never leave the bottom edge a frame behind. Do not use Lisse's hooks or its px `path()`: they measure after the resize. Never edit the CSS by hand; run `bun run gen:corners` in `apps/web`.
- **`smooth-surface`:** a surface with a hairline (composers, bordered cards). Its fill and hairline are two layers, so the content is never clipped. Give it no `bg-*`, `border` or `ring`; set `--smooth-fill`, `--smooth-edge`, `--smooth-r`, or `--smooth-outset:1px` for a hairline outside the box, and add the border's 1px to the padding (`p-px`, `px-[17px]`). It defaults to a card: `--card`, `--border`, `--radius-card`.
- **`smooth-clip` / `smooth-clip-top`:** a surface with no hairline or shadow (grouped rows; sheets, top corners only). The element itself is clipped.
- **Keep the `rounded-*` class.** It shapes the shadow and the overflow clip, and is the corner in browsers without `shape()`.
- **Capsules stay circular.** The shut phone composer is a capsule (`25px` radius, half its `50px` height) with a native border; open, it is a `smooth-surface` at `24px`, concentric with the `32px` toolbar circles.
- `.corner-squircle`, `squircleStyle` and `<Squircle>` are the native `corner-shape: squircle` primitives, a squarer curve; only `AppIcon` uses them.

## Components

### Buttons

- **Primary Action:** Ink fill, white text, `10px` radius (Composer Send/Stop is a `24px` circle; on phones `32px` and Send Blue). Disabled actions recede without shifting layout.
- **Outline / Row Button:** White fill, `1px` `--border-strong`, `10px` radius, `28px–32px` tall, `13px–14px` label. Hover shifts to `--surface-hover`.
- **Destructive Action:** Outline geometry with Vermilion label; `#fef2f2` wash on hover.
- **Icon Button:** `28px` circle, muted icon at rest → ink with `--surface-hover` on hover; `--surface-active` when pressed or open. Always paired with a tooltip (with shortcut hint where one exists). Sidebar and chat-header icon buttons stay `28px` on a fine pointer and grow to `44px` on phones and coarse pointers (see Sidebar).

### Touch

- **One press wash.** Every row and text button that can be tapped — sidebar rows, the phone stack pages' rows, the connect page's rows, tray-vessel buttons, and the rows in bottom sheets (model, permissions, `+`) — presses with the ink wash `foreground / 0.12` (`active:bg-foreground/12`), stronger than the current-row wash so a tap reads on a selected row too. The phone stack pages under **Phone** use the same wash on their rows, the toolbar circles, and the Pair pill. Icon buttons press with `--surface-active`, the same as their open state.
- **Instant in, eased out.** The wash appears the moment a finger lands (`active:duration-0`) and fades over the control's own `150ms` color transition when it lifts.
- **No system flash.** Below `768px` and on coarse pointers `-webkit-tap-highlight-color` is transparent, so iOS does not draw its grey tap box over our wash.
- **Long press is ours.** Buttons, tabs, menu items, options, and session and sidebar rows set `user-select: none` and `-webkit-touch-callout: none` on touch, so a long press opens the row's actions instead of selecting its label or showing a link preview. Message text, code, and fields stay selectable.

### Sidebar (on the tray)

- **Tray-vessel buttons** (`trayVesselButton` in `components/common/tray.ts`): New Chat and the terminal switcher are `34px` white buttons with a `1px` `--border-subtle`, `10px` radius, and Floating Control shadow; `14px` label on desktop, `15px` below `768px`, `16px` icon. The device footer uses the same look at `40px`. On phones and coarse pointers (`< 768px` or `pointer: coarse`) each of these is at least `44px` tall. Hover is only for a fine pointer; a press uses an ink wash (`foreground / 0.12`).
- **Nav rows** (Code review, Plugins): `32px` on a fine pointer, `44px` on phones and coarse pointers, `10px` radius, transparent at rest, `--surface-hover` on hover (fine pointer only), `--sidebar-accent` (ink `0.07`) when current; the weight stays at `450` on desktop (`500` on phones) and the label is `14px` on desktop, `15px` below `768px`. A press uses the same ink wash as the tray buttons, stronger than the current-row wash, so the tap reads on a selected row too.
- **Desktop weight:** everything in the sidebar is `450`, the body weight. Current and unread rows are marked by the wash and the dot, not by weight. Phones keep `500` (the phone medium step) for those.
- **Section labels:** `Chats` is `14px` on desktop and `15px` below `768px`; group headings stay `12px`. Muted Stone, `450` on desktop, aligned to the rows' text edge (`18px` from the sidebar edge). The "Chats" row's view-options button and the search field are `44px` on phones and coarse pointers. On those devices the grouping choices sit in the menu itself; a fine pointer keeps the Grouping flyout.
- **Session rows:** `32px` on a fine pointer, `44px` on phones and coarse pointers, `10px` radius, `14px` title on desktop and `15px` below `768px`, with tabular `12px` age on the right. Working sessions show a pulsing Signal Blue dot. On a fine pointer, hover swaps the age for a `···` menu (rename, background updates, delete). On a coarse pointer the `···` menu stays hidden and a long-press (or a context-menu key) opens the same actions. The phone session list uses a different row, described under **Phone**. The row shows the press wash instead of hover, so a tap does not leave the row highlighted.
- **Right edge:** every row — tray buttons, nav rows, project and session rows — ends `8px` from the sidebar's right edge. The chat list scrolls under an overlay scrollbar (a `4px` thumb in that `8px`, shown on hover or while scrolling) so a native scrollbar never takes width from the rows.
- **Header icon buttons:** Close and search in the sidebar, and the chat-header buttons that open the sidebar, start a chat, or toggle the panel (it sits at the conversation's right edge and moves with it when the panel opens, instead of staying in the window's corner), are `28px` on a fine pointer and `44px` on phones and coarse pointers, with `--surface-active` while pressed or open.

### Composer (a white card with a tab)

The desktop composer is one object in two parts: a white card, and behind its top edge a tinted tab that holds the context line. It sits at the bottom of the vessel in a new chat and in a thread alike, so the first message does not move it; the transcript appears above it. The tab is there whenever there is something to put on it. (Phones use their own composer, see **Phone → Composer**.)

- **Tab:** Composer Tab fill (`bg-composer-tab`: the tray in light mode, a step above the vessel in dark), `12px` in from the card's sides, `14px` top corners, a `1px` `--hairline-composer` ring, no shadow. It pads `2px` above the line and `12px` below it, and the card overlaps those bottom `12px`, so `6px` of tint shows under the line and the card's edge runs across the tab. `data-slot="composer-tab"`. A thread with no project and no notice has no tab; the card stays where it is and the tab grows upward when one appears.
- **Context line (on the tab):** `28px` high, `13px` — the compact size, on desktop and on phones, the label for the chat it belongs to. In a new chat it is the project switcher (`28px` pill, chevron) and, once a project is chosen, its branch in mono `8px` after it, also `13px`, with the same chevron: both are pills you press (hover wash on a fine pointer, the press wash `foreground / 0.12` on touch, `44px` tall hit areas on phones). On the phone composer the project's first letter sits on the message's text edge. In a thread it is the same shape as plain muted text with no hover, chevron or popover (a running chat cannot change projects), with the full path on hover, then the branch; the project never shrinks past `160px` — the branch truncates first. The branch is read-only in a thread: the agent can switch branches itself. In a new chat in a git project, the branch is where the chat works and opens a choice (a menu on a desktop, a sheet on a phone): **Work on `<branch>`** (the project folder, shared with other chats there), **New worktree** (a branch of its own from it, in a separate folder; uncommitted changes in the project folder stay there), or **New worktree from…** another local branch (most recently committed first, loaded each time the choice opens). On a desktop the first two carry a one-line description and the third is a submenu of branches. On a phone the Work in sheet is three plain rows with no descriptions — Work on `<branch>`, New worktree from `<branch>`, New worktree from… (once another branch is chosen: "New worktree from" with that branch in mono after it, truncating first, a check and a chevron) — each with a `20px` icon, a Body title and a hairline under it that starts at the text, none under the last row; New worktree from… pushes a second page in the same sheet (New Worktree From, a Back chevron at the left of the title, the branches as the same rows in mono with a check on the chosen one, a search field past six). Choosing a worktree turns the label into a worktree icon and "New worktree" — or, from another branch, the worktree icon and that branch's name, the way a worktree thread shows its own; worktree or not is remembered per project in the browser, the other branch only until the page reloads. A thread that has its own worktree shows the worktree icon and its branch (`desk/…`) with a chevron instead, opening a menu to copy the branch name, a merge command, and the worktree's path; on a phone the first two are in the chat page's More menu. When that worktree's folder is gone, a notice with Restore sits above the composer and sending waits for it (docs/plan/lody-m2.md). In a thread the tab sits `12px` under the messages; its tint and the card's edge across it make the line read as the composer's, not as the last reply's footer. Terminals are not here: they are rarely touched from the composer and live in the side panel.
- **Notices:** at the right of the context line, `12px` destructive text, one line truncated with the full text on hover; a notice that does not fit beside the project wraps to its own line. They are the feedback of an action just taken (send failed, model cannot read images, too many images, a command unavailable or failed, permissions not changed), plus "No models yet", and typing clears them.
- **Row 1, the message:** two lines at rest (`48px`), in a new chat and in a thread, so the card is the same height on both pages. The textarea has no padding of its own: the text block pads `12px` above and on the sides, with `8px` below it down to the controls. The text is at prose size, unfilled — the card's white *is* the field. It grows with the text (`field-sizing: content`) up to `240px`, then scrolls; a message longer than that is a document, not a message. Enter sends from a hardware keyboard; on touch screens (`hover: none` and `pointer: coarse`) Return only adds a line and the keyboard shows a Return key, not Send — the round button is the only way to send, so a mistap never does.
- **Row 2, controls:** two equal circles anchor the ends: Secondary Fill `+` on the left, ink Send/Stop on the right (pale ink when Send is unavailable; Stop dims while the stop is in flight). Send and Stop are the same circle. The `+` and the send arrow are drawn across `17` of their `24` units (`PlusLarge`, `ArrowUpLarge` in `components/common/icons.tsx`) instead of Lucide's `14`, so they read in a `24px` circle without a heavier stroke. After send, the arrow slides up `8px` and fades, then the square fades in where it stood; when the turn ends, the square shrinks and fades, then the arrow slides up from below. `240ms` below `768px`, `160ms` above, on `--ease-continuity`. A turn that ends mid-flight reverses from the current frame. Reduced motion drops the slide and the shrink and fades in `150ms`. The circle does not move or resize. Between the circles, permissions and model are unfilled text triggers with down chevrons, separated by flexible space. Only Full access keeps a warning pill. Desktop controls are `24px` high with `13px` labels; below `768px` they are `32px` with `14px` labels and at least `44px` tap targets. Keep the targets clear of each other and the textarea; truncate the model label first on narrow screens.
- **Images:** drafts sit above the textarea as `64px` squares, `12px` corners, `--hairline-composer` edge — the picture only, no name or size. A `20px` ink × over the top-right corner removes one (`36px` hit area). Preparing dims the tile under a spinner; a failed image gets a red edge, an alert mark, and the reason as its tooltip. Sent images are `160px` squares with `16px` corners above the bubble. Any image opens in a lightbox over the page (black `/80` backdrop, image fit to the screen, ← → and side arrows for several, Escape or a click outside closes), never in a new tab.
- **Card:** Composer fill (`bg-composer`: white in light mode, `#2a2a2d` in dark), `24px` continuous corners (`--radius-composer`, see Shapes → Continuous corners), a `--hairline-composer` ring that sharpens to `--border-strong` while anything in it is focused, and Composer Lift. It is only an edge, with no padding of its own; the two blocks inside own theirs. The text block pads `12px` above and on the sides and keeps `8px` below it; the controls block pads `12px` on the sides and below, and nothing above. So the text, the `+` and Send all sit on one `12px` inset from the card's edges, and the end circles are `12px` from the sides and bottom. The textarea rests at two lines, so the card is `104px` tall (`12 + 48 + 8 + 24 + 12`) and grows with the draft up to `240px`. `data-slot="composer-frame"` wraps the tab and the card; it takes dropped images. A thread's composer keeps `12px` (or the safe-area inset, if larger) to the vessel's bottom edge.
- **Why a tab, and why at the bottom:** the earlier composer wrapped the card in a tinted tray so the context line had an owner and the card a second edge against the white vessel; it read as two frames around one box. The tab keeps the owner (the line sits on a surface that belongs to the card) without a second outline round the card, and Composer Lift separates the card from the vessel. A new chat used to center the composer and slide it to the bottom when the first message went; with the composer already at the bottom, the page has a question to fill the space, and there is no move to animate.
- **No starters:** a new chat's question and composer are the whole invitation; there are no suggestion chips under it.

### Side Panel

- **Tabs:** content-width pills (`30px` tall, `72px–200px`, title truncates), `14px` label with a `15px` file icon. On desktop the row lines up with the conversation header inside the main vessel, and the panel's own close button shows only when the panel is maximized (the header toggle closes it otherwise). On phones the panel is a full-screen page pushed over its chat and the tab row sits at its top, led by a `44px` Back (`Back to chat`) in the leading corner; with no tabs, the row is Back and the title `Tools`. Opening it pushes a history entry, so the system Back (an iOS edge swipe, Android Back) closes it and leaves the chat on screen; it never stays open over the session list. Active tab gets the Active Wash and ink text; inactive tabs are muted and pick up Hover Wash. Close `×` is a `20px` pill revealed on hover/focus and always shown on the active tab.
- **Content:** shares the main vessel on desktop (no second frame). On phones it fills that full-screen page. The empty launcher's tool tiles are `16px` cards.

### Conversation Flow

- **User Bubble:** Message Bubble fill, `18px` radius, prose type.
- **Tool Confirmation:** `Item` outline card — `16px` radius, white, `1px` `--border`, Card Lift. Muted tool icon, one-line `14px` question (`Run <command>?`, command in mono), muted effect line with `Details ›`, right-aligned `Deny` (outline) / `Approve` (primary). Below `768px` the effect line wraps instead of truncating, and `Deny` / `Approve` take their own row: two `44px` buttons at `14px` that split the card's width, Approve trailing. `Details` keeps its size but gets a larger hit area on touch. Once answered it becomes a trace line.
- **Watched videos** (`watch_video`): the confirmation reads `Watch demo.mp4?` (with `, 0:10–0:16` for a part), its effect line names the model the video goes to, and Details holds the agent's question. Once watched, the trace line opens to the question in a quiet box (`12.5px`, `--surface-subtle`) and the answer as prose, not in a code block.
- **Files Changed:** `16px` card with Card Lift; `36px` header (`14px` count, pill `Review` action), `28px` compact file rows with tabular `+/−` counts.
- **Error Strip:** collapsed `32px` strip (`12px` radius, `1px` `--border`, Card Lift, muted alert icon), title + one-line summary; expands to the full summary and raw JSON. No red tint.
- **Turn Trace:** text-only lines in the compact step; a live turn folds under `Working for …` → `Worked for …`, ending with a shimmering `Thinking` line between steps. While the agent works nobody knows which text is the reply, so every text stays among the open steps in order, and the steps fold once: when the turn ends, or when the provider marks its reply as it starts (OpenAI's `phase`). Then the text after the last tool moves below them. The clock never turns back. A reply with no tools is plain text throughout, with no header. While the model writes out a tool call, the last line says so (`Writing a file`, `Preparing an edit`, `Preparing a command`). A message sent between two tools leaves the steps above it open until the run ends, with no copy or changes card. If the header has scrolled off the top when the steps fold, the paragraph being read stays where it is (`ReadingHold`). See docs/plan/turn-text-phase.md.
- **Transcript pills** (`transcriptPill` in `components/chat/transcript-pill.ts`): `Worked for …` and `Show full message` stand on their own in the transcript, so they are buttons in shape too. At rest they are plain Compact text in Muted Stone; on hover the label turns ink on a `24px` pill of `--surface-hover`, and a press uses the press wash (`foreground / 0.12`), with a mouse as well as a finger. The pill pads `8px` (`4px` after the chevron) and hangs `8px` to the left, so the label keeps the prose's left edge; under a right-aligned user bubble, `Show full message` aligns its pill's right edge with the bubble instead. The reply starts `8px` under `Worked for …`, and `Show full message` sits about `8px` under the text it continues; on touch that second gap stays wider to leave room for the `44px` hit area. Tool lines inside the trace stay text-only.
- **Code Blocks:** Code Well fill, `1px` `--border`, `12px` radius, flat. Language header (`12px` mono) and hover copy button sit flush inside.
- **Rich Reply:** a ` ```ui ` block in a reply, drawn as components (`components/chat/ui-block`, catalog in `lib/ui-block/registry.ts`). One frame like the other conversation cards — a `smooth-surface` at the card radius (`16px`, `20px` on a phone) with Card Lift, `16px` padding, `12px` between items; a block that starts with `Card`s has no frame of its own, each Card is one. A Card inside the frame is a Code Well fill at `12px` radius, no border. Text is one step under Prose (`14px`), small text and tables `13px`, labels `12px` in Muted Stone, a Stat's number `20px` semibold with its change beside it in Success, Destructive, or Muted Stone; all of them step from `--prose-size`, so Text size moves them. A Badge keeps its word in ink on the tone's subtle fill, the tone in a `6px` dot: colored text on its own wash is too faint at `12px`. A Callout is the subtle fill with a `16px` icon in the tone. A Table has hairlines between rows only, lines numbers up on the right by itself, and scrolls sideways with faded edges before a column gets narrower than about eight characters. In a Row items share the width and wrap at their least: Stat `80px`, Card and Option `168px`, Chart `240px`, others `150px`; Badge keeps its size; a Divider stands upright. A component fades in over `180ms` as it streams in, by opacity only, so nothing already shown moves. Desktop hover shows a `24px` Source button in the corner; Source lists what was wrong with the block, and a block that cannot be read shows as code with the reason under it.
- **Rich Reply data:** a **Chart** is drawn at the block's own width with a `168px` plot, `12px` labels and hairlines; series take `--chart-1` to `--chart-5` in order (blue, teal, amber, violet, pink; each at least 3:1 on the card, with dark values), never a meaning, and two or more get a legend. Bars and areas start at zero; a line leaves zero only when all its values are far from it. One series of bars writes its values over them and drops the scale; bars whose labels do not fit under them lie on their side, every label and value written out. Hover, a tap, or a drag across shows a point's values in a popover on the side with room; the plot is a slider, so arrow keys step through it and a screen reader says each point. **Progress** is the context meter's `6px` bar in Signal Blue with the count or percent at the right. **Steps** is a column of `16px` status icons (done, in progress, to do, failed, skipped: a shape each, not only a color) joined by a hairline. **Tabs** use the segmented control's track; panels stay mounted and the choice holds while more tabs stream in. **Compare** lays its Options out like Cards; the suggested one has a Success ring and a check mark instead of a word, so it fits a reply in any language.
- **Rich Reply actions:** **Choice** is a wrap of outline buttons (`32px`, `10px` radius, Input Stroke) that send their label as your message. They work only in the latest reply while the agent is idle, and dim to half otherwise. While one sends it holds a spinner; once answered, the option that matches your next message keeps a Signal Blue edge, wash and check, and the rest stay dim; an answer typed instead leaves none marked. A failed send says why in red under the buttons and they work again. **FileLink** is a Muted Fill chip on the line of text (file icon, name, `:line`) in Accent Blue that opens the file in the side panel's Files tab, on that line: the line gets a Signal Blue wash and sits a third of the way down. A path outside the chat's folder is the same chip in ink with nothing to press.
- **Diff Lines:** added `--success-subtle` with `+` gutter; removed `--destructive-subtle` with `−` gutter.
- **Transcript Outline:** at `lg`+, a rail of `1.5px` bars at the conversation's left edge; hover opens a `280px` popover-token card with that exchange.

### Settings

- **A dialog, not a page.** On desktop, Settings opens as a large dialog over whatever page is showing (`SettingsDialog`), the way the phone opens it as a sheet: settings are a quick task you come back from, so the conversation stays in sight, dimmed, and returns exactly as it was (HIG `modality.md`). It is `min(1120px, 100vw − 48px)` × `min(820px, 100dvh − 48px)`, Dialog radius (`20px`), Modal shadow, the usual scrim. Left, a `248px` column on the tray fill: Search settings (focused on open), the sections, and the account at the foot. Right, the section on white, its column `max-width: 720px`, scrolling inside the dialog; a ghost ✕ sits in the top-right corner. ✕, Escape (which first clears a search), a click on the scrim, and the browser's Back all close it. The URL still names the section (`#/settings/<id>`), so links and reloads open the dialog on it over the workspace (or the host list on a hub). Opening it from the app pushes one history entry; choosing a section replaces it, so Back closes the dialog rather than walking the sections, and closing goes Back to the page underneath. Opening and closing fade the dialog; the page under it never slides. Below `768px` it is the phone sheet (**Phone → Settings**).
- **Page title:** Headline.
- **Group title:** `14px` / `600` / ink above each card — structure reads first.
- **Card:** `16px` radius, white, `1px` `--border`, flat, `16px` side padding.
- **Row:** label `14px` / `550` / ink, hint `12px` / Muted Stone below it, control on the right. Space alone sets rows apart on desktop, with no hairline between them: `24px` from one row to the next against `4px` from a label to its hint, so each pair reads as one setting. Long lists with an action on every row (providers, models, apps) keep their hairlines, which carry the eye across to the button; so do phones, as in iOS Settings. A project's name and path are both `14px` (the path stays mono). Other paths stay the small mono size (`12px`).
- **Page description:** one Muted Stone `14px` line under the title saying what the section is for.
- **Segmented control** (`components/ui/segmented.tsx`): the choice for two or three options — a Muted Fill pill track, `2px` in, with the chosen option a white pill (Floating Control shadow, `--border-subtle` ring); `28px` high with `13px` labels on desktop, `36px` with Subhead on phones. An option that needs care (Full access) is red when chosen. A radio group: arrow keys move the choice, and only the chosen option is in the tab order. Icon-only options (Theme) carry a spoken name.
- **Video model** (Models): one row whose button shows the model in use (`Automatic · <model>`, or the pick) and opens a menu of the models that take video. On a phone it is a row under Default Model and Models that opens a page of check rows; choosing goes back.
- **Sections, in order:** General, Application, Appearance, Models, Worktrees, GitHub, Hosts (hub), Account. A hub with no host open lands on Hosts. Background updates and Activity are hidden for now (`hidden` in `settings-sections.tsx`): not in the list, the phone list, or the search, but their code and tests stay and a direct link (`#/settings/background`, `#/settings/activity`) still opens them.
  - **General** — how the agent runs for this browser. *Global Permissions*: Permission preset (Ask / Auto / Full access), the permissions a new chat starts with; a chat changes its own from its menu or `/permissions`, and that no longer moves the preset. *Input Box*: Queued messages (Queue / Send Immediately) — what Enter and the send button do while the agent works, ⌘/Ctrl+Enter doing the other; Send message (Enter / ⌘ Enter) — the key that sends, the other adds a line (a soft keyboard's Return always adds a line). *Replies*: Rich replies, a switch that belongs to the host rather than the browser (its footer says so): whether the agent is told it can answer with ` ```ui ` blocks. It is left out while the host has not answered, with no host open, and on a host too old to have it. A refused change moves the switch back and says why in red under the card.
  - **Application** — this browser, the version, storage, and projects (what General held before).
  - **Worktrees** — the disk chats' worktrees take on the host, and freeing it by hand (docs/plan/lody-m2.md §10). Nothing scans or releases on its own. One group, *Worktrees · total size*: one row per folder, biggest first — the chat's title (`+ N more` when a pi CLI chat shares it) over the branch in small mono, the hint `size · project · Active … ago · In use`; Open chat and Release on the right. Release confirms in place like removing a host (Cancel, then a red "Release 300.0 MB"); a worktree in use (a turn, a background task, or a terminal open in a browser) has Release disabled. A folder no chat knows is "No chat" ("Left behind by a deleted chat"); one git no longer knows is "Unknown folder" with its path, and its button is Delete, confirmed as a red "Delete, unsaved". The result is a plain line under the rows ("Freed 300.0 MB. Work left in it was committed to desk/…"), errors in red. On a phone it is a row under *Agent* and shows this layout reflowed.
  - **Appearance** — *Chat*: Conversation steps (Default folds a finished turn into "Worked for …"; Verbose keeps the steps open) and Text size (Small / Default / Large: `--prose-size` moves `2px` either way, for Markdown, bubbles, and the message being written, on every screen). *Appearance*: Theme (System / Light / Dark), Contrast (Default follows the OS's Increase Contrast; Strong always), Font (Default is Google Sans on desktop and the system font on phones; Google Sans, Inter, or System pins one).
- **Where they live:** `state/prefs.ts`, one localStorage key each, per browser. The display ones are attributes on `<html>` — `.dark`, `data-contrast="more"` (darker Muted Stone, a stronger Faint, and every hairline a step up, in both themes), `data-font`, `data-text-size` — so they apply at once and swap tokens rather than restyle components.

### Menus, Pickers & Dialogs

- **Menus:** `16px` popover, `6px` padding, `10px` rows at `14px` (`8px` × `6px` padding); no separators between plain items.
- **Slash Menu:** opens toward the empty space the layout leaves: on desktop always over the composer (docked at the bottom in a new chat and a thread alike); on phones under a new chat's composer (centred, nothing below it) and over a thread's. Its anchor is the tab and the card together, so opening upward it clears the tab. The side is decided by layout, never measured, so it is right on the first frame; height is capped in CSS (`min(360px, 40dvh)` under, `min(360px, 50dvh)` over) and the list scrolls inside. It spans the composer's full width, so it takes the composer's corners (`20px`) with `6px` padding and `14px` rows (`20 − 6`, concentric); `32px` rows at `14px` with a `15px` icon. A `12px` gap separates it from the composer — wider than either panel's padding, so they read as two objects. Popover shadow and a `--border-subtle` ring. Typing `/` in an empty box always opens it: Escape closes it for the draft as it is, and any edit reopens it.
- **Model Picker:** searchable (`280px`), hairline dividers between namespaces, inline muted descriptors, right-aligned check; hover shows a detail card with capabilities, context window, and model ID. Mobile: a sheet of its own design (Phone → Model).
- **Dialogs:** `20px` radius, `20px` padding, Modal shadow; `18px` / `600` title, `14px` description.

## Phone

Below `768px` the app is a stack of full-screen pages. These pages take Apple's Human Interface Guidelines as their design principles: a large title, an explicit Back control next to the system Back gesture, bottom sheets for search and customize, and hit targets of at least `44px` (the web stand-in for 44pt). They do not use Liquid Glass. Fills stay opaque and edges stay hairlines; the two translucent surfaces are the chat page's top bar and the composer, where content scrolls under them (both below) — the same circles as every page bar (`--card` fill, `1px` `--border`). Every color on these pages is a token (Grouped, Control Fill, Faint, Offline, plus the shared text and hairline tokens), so they follow dark mode with the rest of the app.

- **Devices.** On a hub there is no page for choosing a device on the way in: the app opens on the workspaces of the device last picked on this phone, online or not (`landingPath`; kept in `localStorage`, `agent-desk.phone.device`). With nothing picked yet, or that device gone from the account, it is the first one online. The landing replaces the URL and plays no slide. The picker sits beside the avatar on the workspaces page and on All devices: a `44px` pill (`--card` fill, `1px` `--border`), the device's name in Body medium, truncated, a `16px` chevron, and an `8px` Offline dot in front when it is offline. A standalone desk has no picker.
- **The Devices sheet** (`DeviceSheet`, grouped background) has a search field pinned on top, then white cards: All devices; **Online** and **Offline**, a row per device with its name in Body and a Footnote line (a green dot and Online, or an Offline dot and when it was last seen); and Connect a Computer… in Signal Blue. Icons sit on `32px` tiles (`8px` radius): Control Fill for a device, the blue subtle fill for the other two rows. The one in use has a blue check. A pick closes the sheet while the page under it is swapped in place: it is a filter, so it replaces the URL, plays no slide, and the system Back does not walk through devices. Connect a Computer opens the bind command on a page of the same sheet, and the new device is picked once it is bound. History: one entry for the sheet, one for that page. The sheet is mounted above the open device, so it outlives the switch. A notification that opens a chat on another device does not change the pick.
- **All devices** (`#/hosts`) lists every device's workspaces under its name (a `44px` Subhead heading with a monitor icon; a tap picks that device alone), with Offline and its dot at the right of one that cannot be reached. The rows are the workspaces page's; one opens that workspace on its own device, and Back returns here. No search, add, or composer: those belong to one device. With no devices bound, it says "No devices yet" with a blue Connect a Computer… pill, and there is no picker.
- **Workspaces** (`#/hosts/<id>`) is one device's page, the root of the phone's stack. Its top bar is the account avatar, the device picker, and circular search and add. While the device is offline it shows only "<name> is offline", when it was last seen, and Choose Another Device: no search, add, or composer. In Review is not on this page. The section label is "Workspaces". A repo row uses a folder icon; a folder that is not a repository uses a home icon. A session count shows when the workspace has chats. "Add Workspace" uses a folder-plus icon in the same gray as the other folder icons and opens the existing new-project dialog. There is no back chevron: nothing is above it. The same bottom composer pill sits on this page.
- **Session list.** Tapping a workspace pushes `#/hosts/<id>/w/<projectId>`. On the left, a circular Back returns to the workspaces page (a pushed visit uses history Back; a deep link replaces the URL). On the right, circular Search and Customize. The large title is the workspace name. It is Large Title (`text-large-title`, `34px`) at `font-medium` (the phone medium step, `500`), normal width. Row titles stay at the body weight. A session opens the existing chat. Back from that chat returns to this list.
- **Rows.** A status dot, then the session title (Body, `17px`), then a subtitle (Footnote). The dot is Signal Blue while the session is `working` (it pulses) or unread, and a neutral gray otherwise. The subtitle is the workspace name and the updated time, led by a small branch icon. Customize can hide either part. There is no Merged, Draft, In Review, Git, Source, or runtime label — a session does not have those fields. A tap opens the chat on the existing thread page. A long-press still renames, mutes, or deletes. The row is at least `64px` tall.
- **Grouping.** Customize is a bottom sheet. Group by Status (Working, then Settled), Workspace, Date (Today, Last 7 Days, Last 30 Days, Older — the desktop sidebar's buckets, from `groupByRecency`), or nothing. Sort is recently updated, the only order this data supports. The choice is remembered in `localStorage` on this browser (`agent-desk.phone.session-list`). It is not a settings page.
- **Sheet heights.** Every sheet on a phone is the same height, about `92%` of the screen, leaving a strip of the dimmed page above it: the big sheets (Search, Customize, +, Settings, Add Workspace, Changes, chat Details) and the pickers (Permissions, Work in, Start in, Model, Queue, the context meter) alike. A picker with a few rows leaves empty space below them rather than shrinking, so its content sits above the keyboard and a sheet never changes size while a search narrows it. Desktop is unchanged: there the Queue sheet still fits its rows, up to `85%`.
- **Search** is a sheet about `92%` of the screen, so the dimmed page stays visible above it, with a circular Close, a centered title, and a field that filters this host's sessions by title. A result opens that session. Close with the X or by dragging the sheet down. Customize uses the same sheet.
- **Composer.** Every phone composer is one surface, `PhoneComposerSurface`: drawn by one component, `Composer`, on the workspaces and session-list pages (where it opens the New Chat page, below) and on the chat page. **It is frosted glass**, shut and open: Composer Glass over a `24px` blur, so what scrolls under it tints the card without being readable. It is opaque (`--composer`) with Reduce Transparency or Strong contrast. On the chat page the transcript runs on under it: the list is `26rem` longer than its room and pads its end by the same `26rem` (`data-under-composer`), so the end, the pinned question and the hold while typing are where they would be if the list stopped at the composer; the messages fade into the page toward the bottom of the screen, so none show under the card's lower edge. Send and stop are Send Blue. Shut, it is one `48px` row inside a `1px` hairline with a `25px` radius (half the `50px` pill); open, the radius is `24px`, concentric with the `32px` circles `8px` in. Both are real lengths, so the `1px` step eases with the shadow — a `rounded-full` radius would draw the card as an ellipse while it grows. On every page it sits `12px` from each side (the chat page's messages keep their `16px`): `+`, a stand-in for the message, and the send / stop circle; both circles are `32px` with a `44px` hit area. Tapping the stand-in — anywhere on the empty part of the row — grows the card upward (only a click opens it: opening on press would slide the model picker in under the finger before the click lands): a message area opens above the row (Body, `17px`, two lines at rest, up to `240px`), its grid row going from `0fr` to `1fr` over `300ms` on `--ease-continuity` while its content fades up `8px`, and the Composer Lift shadow fades in. `+` and send never move; the stand-in fades out and the model picker slides in beside send. The message is one element in both states — shut, it sits in the `0px` row, out of the tab order and hidden from assistive tech, so the stand-in can focus it inside the same tap and iOS opens the keyboard at once. Above the message, the open card shows a notice and attached images. On every page a tap anywhere on the open card that is not a control — its padding, the gap above the message, the empty middle of the row — focuses the message, so the keyboard comes up wherever the card is tapped, not only on the field's two lines. On the chat page it stays open while there is a draft, an image, an error, a sheet open from it, or a new chat, and otherwise closes when focus leaves it — at once for a tap outside (which also lets the keyboard go; scrolling the messages, or the arrow to their end, is not a tap and keeps both), `120ms` after a blur, so a tap on the model picker is not mistaken for leaving. Both lift above the on-screen keyboard (`useKeyboardInset`), and both let the message go when the keyboard goes away without a blur (`useKeyboardDismissed`). The keyboard is read against a hidden `100svh` probe, never against `innerHeight` alone: iOS 27.2 shrinks the layout viewport with the keyboard too, so the old `innerHeight - visualViewport.height` reported `59px` where the accessory bar was, lifted the card by nothing and left it under that bar, and read an open keyboard as a closed one. Where the layout viewport still fills the screen the lift is its overlap with the visible area; where it shrank with the keyboard, it is what the layout viewport leaves uncovered. A lift that moves under `4px` keeps its last value, so the page scrolling under the keyboard does not slide the card: iOS puts the keyboard away the moment its own dismiss key is tapped, or the keyboard is dragged down, and the field keeps focus, so the next tap — Back — only left the field and had to be tapped twice. Focus leaves with the keyboard; a card with a draft keeps it and the draft, an empty one settles shut, and Back goes back in one tap. There is no microphone: the app has no voice input.
- **New Chat** (`PhoneNewChat`) is a page, not a card over a dimmed list. Tapping the composer's row on a list page expands an opaque page surface directly out of that pill's bounds and `25px` corners to fill the screen (`460ms`, `--ease-continuity`), while the list behind recedes (`scale(0.94)` under a `30%` scrim) and the same composer grows into its card (`420ms`) with the context pills rising above it. The surface is a layer of its own behind the composer, so its clip never cuts the card while the keyboard lifts it. Over it, the greeting fades up once the opaque edge sweeps past the center (`140ms` delay) and the top-left circular Close, with the computer beside it, fades in as the edge reaches the top (`240ms` delay), so nothing ever overlaps or ghosts over the list. Closing reverses the motion (`440ms`, `--ease-continuity`): Close clears in `60ms` and the greeting in `85ms`, the surface waits `45ms` so Close is never over the list's Back, then contracts back into the resting pill (and leaves the page before its animation is released, so the full page never shows for a frame), the list returns to full scale, and focus returns to the pill trigger. Mid-flight Back or reopen picks up from the current frame without jumping. On the page: the circular Close in the top left and, `8px` after it, the computer the chat runs on (on a hub: a `40px` pill as tall as the circle, a monitor icon and the host's name in Subhead Muted Stone; it names the open host and does not switch it, so no chevron); the greeting, centered in the space the composer leaves — the time of day and the display name ("Morning, Albert"; "Good morning" without a name; Morning from 5, Afternoon from 12, Evening from 18) in Title 1 semibold over "What should we work on?" in Body, Muted Stone; and, above the card, a row of `36px` pills that scrolls sideways past the screen — the project and its branch. The keyboard lifts the pills and the card, and the greeting moves up with them. It is not a route on the list pages because iOS opens the keyboard only for a field already on the page and focused inside the tap; the message is one element throughout. It takes a history entry, so the system Back closes it, as do Close and Escape; the draft stays, and a reload keeps the page open. After an iOS edge swipe it goes at once, since the browser has already played the move. The `+` is the chat's sheet (tapped on the shut row, it opens the page under the sheet), and `/` opens the command menu above the pills. Sending opens the chat in the page's own history entry, so Back from the chat is the list; the two cross-fade over `260ms` (`data-nav='fade'`) rather than slide, since the composer is at the bottom of both. `#/new` (the chat's More → New chat) is the same page from the same parts, without the keyboard. With Reduce Motion, clip expansion, list scaling, and vertical translation are removed and only a `150ms` fade remains.
- **Model** (the composer's model button, and `/model`) is a sheet on the grouped background with two things in it: the models, then **Effort** below them. The models are `48px` rows in a white card (Body name, its variant or context window in Footnote, a Signal Blue check on the one in use), one card per group, named only when there is more than one; past five models a search field is pinned on top. Effort is a card of its own with one row, the value in Muted Stone and a chevron, and a Footnote note under it; it shows only for a model that offers levels, and steps aside while a search is on. The row opens the Effort page inside the sheet: a row per level the model takes, its name and a Footnote line on what it is for, a check on the one in use. Choosing a level goes back to the models with the new value showing; choosing a model closes the sheet. History: one entry for the sheet and one for Effort, so the system Back goes from Effort to the models, then closes. Desktop keeps its menu with side panels.
- **Start in** (the new chat's project chip, on the list pages and the chat page) is a picker sheet like Work in and Permissions beside it: one row per project (`48px`, a `20px` folder icon, Body name, a check on the one in use), and Add Workspace under a hairline. Past six projects a search field sits on top (Control Fill, Body, Return picks the first match) and the sheet holds its `92%` height while results narrow. Add Workspace closes the picker and opens the Add Workspace sheet, which browses the machine's folders; what it adds becomes the project the chat starts in, and the draft stays. A form in a sheet opened from inside the composer stops its submit from bubbling (React carries a portal's events up the component tree), so the keyboard's Go there never sends the message.
- **Apps** (Settings → Agent → Apps, `PhoneApps`) is the page for connecting an app on this host: MCP servers from the catalog, recommended Agent Plugins, plugins already installed, and MCP servers added by hand. It stays inside the sheet it is opened from — Settings, or the composer's + (MCP Servers → Connect Apps…) — since a sheet over a sheet would fight the Back gesture (HIG `sheets.md`). Under the search field (Control Fill, Body, Return says Search; it is not focused on open, so the keyboard stays down) a row of chips scrolls sideways: All, Connected with its count in Muted Stone, then a chip per category that has something in it. A chip is a `36px` pill with a `44px` hit area, Subhead, the chosen one on the foreground fill with the background color for its text. Recommended, Installed and Your Servers are grouped cards. A row is at least `64px`: a `40px` white tile (`10px` radius, hairline) holding a `28px` mark, the name in Body with a Faint shield when the plugin runs hooks, the description in Footnote at two lines, and the publisher in Faint Footnote. Connect is a `32px` pill in Control Fill with a `44px` hit area, so a row of three lines does not look crowded by it; Connected and Off are Muted Stone with no fill, Sign In adds a `6px` red dot, Review is warning text, and a busy row shows a spinner in the same pill. A tap on the row opens the app; a tap on the pill connects it. An app that needs nothing is written at once. One that signs in with OAuth opens a page of its own. On a host behind a hub the page is Open <Name> (blue) with the footer "Approve access on <Name>, then come back to this tab. It finishes on its own." and a spinner line in Footnote, "Waiting for <Name>…"; there is nothing to paste and no Finish. The provider sends that tab to a hub page that reads "Connected to <Name>" (a `52px` green check, Title-size heading, Muted Stone text, light and dark from the system), and this page goes back to Apps with the green line (docs/plan/mcp-oauth-hub-callback.md). A standalone desk keeps Open <Name>, then Paste the Address, monospace, Finish in the title bar gray until something is pasted. A token or an API key is a page with one password field and Connect in the title bar, gray until it has text. A plugin previews first and says, in red Footnote, that its hooks run on this host. Add from Git or Folder… and More in Plugins sit in a card at the bottom; More in Plugins closes the sheet before it opens Plugins, so Back from Plugins returns to the page under Settings. An app's page says what connecting gives the agent, the same way for a catalog server and an installed plugin (`app-detail-parts.tsx`). On top, centered: a `64px` tile, the name in Title 2 semibold, the publisher (and a plugin's version) in Footnote, the description in Muted Stone Subhead, and a Faint Footnote line counting what it brings ("1 MCP server · 25 skills · 1 hook"). Not added yet, a blue Connect row comes first, with a footer saying what it will do (sign in next, paste a token next, or nothing more). Account (a server that signs in or takes a token): Signed In or Not Signed In, then Sign In, or Sign Out in red; Replace Token. MCP Server (MCP Servers · n for a plugin): a row per server with its URL or command and its state (a colored dot and Connected, Needs Sign-In, Failed, Off), then a Tools row with the count that opens the tool names in place under it, in monospace Subhead, with a chevron that turns (`disclosure-controls.md`); the footer says read-only tools run without asking and the rest follow the chat's permissions. Skills · n: name and a two-line description, with a switch each on an installed plugin; five show, then Show All n Skills. Hooks · n: the event and the command in monospace, never folded away, with a footer that they run on this host with your access. Then Turn On (and Check for Updates for a plugin), About (license, repository, homepage and policy links), and at the bottom Remove, or Keep Plugin Data and Uninstall, in red and confirmed in an action sheet. A plugin waiting for review shows Needs Review with Approve Changes above everything it brings. The search field matches names, descriptions, publishers and a plugin's skill names, and while it has text the chips do nothing. The choice of chip lasts for this opening of Settings and is not remembered. A link can open a page directly (`#/settings/apps/sign-in/notion`); its title comes from the app, Back goes to the Settings list like any linked page and the system Back closes the sheet, and a finished sign-in lands on Apps with the green line. On a computer the same list is the Apps section of the Settings dialog, and connecting opens the dialogs the Plugins page uses: Connect on a token or key app opens the one-field form at once, and Sign In first shows the app's dialog, because its Sign In opens the provider's window straight away. The same link opens that app's dialog there, on its sign-in.
- **The "+" sheet** (Context) is one Add list: Photos, Skills, MCP Servers, Permissions. Every row is an icon, a Body label, and — for a row that opens a page — a value in Muted Stone and a chevron; the hairline under a row starts at its label and the last row has none; the row presses with the ink wash. There are no modes and no command search (commands and prompts are typed after `/`). Skills, MCP Servers and Permissions each open a page inside the same sheet, with a circular Back on the left and Done on the right (`PhoneDoneButton`: a Signal Blue circle with a white check, `44px` in a sheet's title bar): Skills lists the project's and your skills by name only — no icon (the same sparkle on every row said nothing) and no description (it wrapped each row to several lines) — with the hairline starting `16px` in at the name and the ink wash on press; a tap puts `/skill:<name>` in front of the message, which is easy to undo; MCP Servers groups Needs Attention (a server to sign in to, with a red dot and Connect, which opens your own server's Apps page in the same sheet, straight on its sign-in page when it signs in with OAuth; a project's server, or one a plugin brings, closes the sheet and opens Plugins → MCPs), then Personal and Project, each with a green dot when connected and a switch, and a Connect Apps… row under them — also under "No MCP servers yet." when there are none — that opens Apps in the same sheet: the Settings → Apps pages (`PhoneApps`) on the grouped background, with their own title-bar buttons (Connect, Finish) in Done's place, so connecting an app never leaves the chat. Back from Apps returns to MCP Servers, which loads its list again, and a finished sign-in goes back to the page it came from. Every page of the sheet has a history entry (`useSheetHistory`), so the system Back walks back a page at a time and then closes the sheet over the chat; More in Plugins closes the sheet before it opens Plugins; Permissions lists the three modes with a check on the one in effect.
- **Permissions** are a chat's setting, set from the composer's "+" sheet (the Permissions row shows the mode, Full access in red); `/permissions` opens the sheet on that page. They are not in the chat page's More menu, which keeps New chat and Tools. A new chat from the list pages starts with the current default. Full access also puts a red shield on the model button, so the state is visible where people send.
- **Chat.** The chat page's top bar matches the session list: a circular Back on the left, the chat's title in Headline, and a circular More on the right (New chat, Tools, which opens the side panel, and Permissions). The circles are the same opaque `PhoneCircleButton`s. The bar floats over the transcript on a translucent material (`.phone-bar-material`: the vessel at `72%` with a `20px` blur), so messages scroll under it; the transcript is padded by the bar's height, which the scroller also uses when it pins a message, and the top scroll fade is off so text under the bar blurs instead of vanishing. A `--border-subtle` hairline appears under the bar only when there is content above. With Reduce Transparency the bar is opaque. The offline banner sits under the bar. **The keyboard covers the messages; it does not push them.** Wherever the list is when the message field is tapped — at the end too — every line stays where it was while the card and the keyboard rise over it, and is still there when they go. What they cover is a scroll away with the keyboard still up, or a tap on the arrow to the end. Opening a chat, sending, and a reply at rest at the end follow as before; on desktop the list still follows its bottom edge. The page itself never moves: the card, the top bar and a field with nothing to scroll do not pan, since iOS would drag the whole page by them.
- **Rich replies** (` ```ui ` blocks) use the phone text styles: Body text, Subhead for small text and tables, Footnote labels, Title 2 for a Stat's number. Cards in a Row and Options in a Compare stack, tabs are `40px` tall, a tap on a chart shows that point's values and a drag scrubs across it while the page still scrolls up and down, a Grid has at most two columns (by the block's width, so a narrow desktop column does the same), and a wide Table scrolls inside the card, never the page. A Choice's buttons stack full width at `44px`; a FileLink opens the Tools page on that file, and Back returns to the chat. There is no Source button on touch: it would sit on the content for good, and Copy under the reply has the source.
- **Pressing a row.** The wash covers the row from the separator above to its own separator: the separator is the row's bottom edge, never inside the row's padding. A row whose actions menu is open keeps the wash.
- **Separators in a card** start at the row's text and stop `16px` short of the card's trailing edge (`12px` in the Work in sheet, matching its leading inset), as in iOS Settings: the trailing inset is a margin on the row's content, not padding inside it, so the hairline ends with the chevron instead of running into the corner. The wash still covers the whole row.
- **Settings** is a large sheet (`Sheet`, about `92%` of the screen like every phone sheet, on the grouped background) over whatever page is showing, opened from the account avatar on the workspaces page and on All devices. A sheet, not a pushed page: settings are a quick task you return from, the dimmed page stays in sight, and ✕ or a swipe down closes it (HIG `modality.md`, `sheets.md`). Its list puts the settings themselves first, iOS-Settings style, as white inset-grouped cards: the account card (avatar initial, email, "Account, password, and signed-in browsers"); *Chat* — Permission Preset and Queued Messages with their values, Keep Steps Open as a switch; *Appearance* — Theme, Text Size, Font with their values, Increase Contrast as a switch; *Agent* — Apps (its value reads "2 Connected" when any are), Models, Rich Replies as a switch (an error shows under the card in red Footnote), Worktrees, GitHub (Hosts on a hub; Background updates and Activity are hidden for now); *About* — Application. The send key is not shown: a phone's keyboard always adds a line. A value row opens a choice page (one card, a check on the chosen option in Signal Blue, red for Full access; choosing goes back); a section row opens that section's page. Pages live inside the same sheet with a circular Back and Done (the blue check circle); a section's own pages (a provider, a form) go deeper on the same stack, each with a history entry of its own. The search field filters the rows by name and the words behind them. The sheet takes a history entry, and a page inside it another, so the system Back walks back inside the sheet and then closes it; ✕ and Done unwind those entries. A `#/settings/<id>` link on a phone opens the sheet on that page over the workspace and puts the workspace back in the URL. Rows: Body name, Body value in Muted Stone, Faint chevron, the hairline starting at the name; switches are the iOS `51 × 31` track (`PhoneSwitchTrack`, shared with Customize).
- **Forms and settings pages** (`components/mobile/phone-form.tsx`) follow iOS Settings rather than the desktop's cards (HIG `entering-data.md`, `text-fields.md`, `sheets.md`). One thing per page: a collection (providers, signed-in browsers) is one row with a count or value that opens a list, an item opens a page of its own, and a form is a page of its own — nothing edits in place inside a list. White inset-grouped cards on the grouped background; rows at least `48px`, Body text, Footnote subtitles, the hairline starting at the text. A field is a row: its label on the left at a fixed width (Current, New, Verify) or none when the group title says it (a key to paste), the input filling the rest at `17px` so iOS never zooms. Each field sets its keyboard and autofill: `type`, `autocomplete` (`current-password`, `new-password`), `autocapitalize="off"` and `autocorrect="off"` for keys, paths, and URLs, and `enterkeyhint` (Next between fields, Go or Done on the last). The page's action — Save, Add — is a blue pill in the title bar in Done's place (Back and Save, never Back, Save, and Done), gray until the form can go; the keyboard's Go submits the same form. Problems show under the card in red Footnote as they are typed (too short, does not match), never in a dialog. A destructive action is a red centered row at the bottom of its page (Sign Out, Remove Key) and confirms in an action sheet from the bottom: the question in Footnote, the red action, and Cancel apart below it. Long lists (models, providers to add) open on their own page with a search field on top. Account holds the Display Name (one field, Save; empty clears it), which greets you on a new chat and heads the account card in Settings, over the email. Models, Account, and Background updates are built this way (`PhoneModels`, `PhoneAccount`, `PhoneBackground`, sharing their data with the desktop sections through `models-data.ts`, `account-data.ts`, and `background-data.ts`); Activity, Worktrees, Hosts, and Application still show their desktop layout reflowed. Background updates keeps its two main switches and its values (quiet hours as time rows, limits as number rows on the numeric keypad, saved when the field is left) on its first page; Notifications, Schedules, and Webhooks are rows with a value or count that open their pages, and the webhook signature notes live on a webhook's page. A choice inside a form (the chat a webhook wakes) is a page of its own, and what was typed is kept when it comes back.
- **Add Workspace** (the workspaces page's + and Add Workspace row) is a large sheet that chooses before it types: it opens on the server machine's folders where the last browse left off, a row per folder with a Faint folder icon, Parent Folder on top; a tap goes in, and Add in the title bar adds the folder showing, named after it, and opens it. A folder that already is a workspace reads Open. Type a Path is the fallback, a page with Path (monospace, no capitals or corrections, Next) and Name (the folder's name as its placeholder, Go), Add waiting for a path. Its history works like the Settings sheet's (`useSheetHistory`): the sheet takes an entry, Type a Path another, so the system Back goes from Type a Path to the folders and then closes the sheet with the workspaces page as it was; ✕ and a swipe drop the entries, and after Add the entries go before the new workspace opens, so Back from it returns to the workspaces page, not into the sheet.
- **Changes** (the card under a finished turn that wrote files) is built for the phone instead of the desktop card shrunk (`PhoneFilesChangedCard`). The header row reads "Changes" with the file count in Muted Stone and the turn's `+` / `−` totals at the right in Success and Destructive; under it a row per file (`48px`, a `20px` file icon, the name in Body, its own counts in Subhead), five files and then "N more". Counts come from git through the same turn-mode requests the desktop panel makes, so the card first shows names and fills in counts as they load. Every row presses with the ink wash. A tap opens the turn's changes in a large sheet over the chat (`PhoneChangesSheet`), not the side panel, on one page: no second level that repeats the card. Under the title "Changes" a `44px` line reads the file count and the totals in Subhead, with Expand All / Collapse All in Accent Blue at the right (two files or more). Every file is a `56px` disclosure row (`disclosure-controls.md`): a chevron that turns down when open, a `20px` file icon, the name in Body, its status and folder in Footnote, its counts in Subhead; a tap opens its diff in place under it. The row sticks to the top of the sheet (opaque, hairline under it) while its diff scrolls, so it can always be closed; closing a stuck row brings it back to the top. The header and "N more" open the sheet as it was left (a turn with one file opens it); a file on the card opens the sheet with that file open and its row at the top. Open files are remembered while the chat is on screen (`outline-views.md`). A diff is one column (unified), lines wrap, `13px` code with `20px` lines and no header of its own; until the patch is in, an open file says "Loading diff…". The list comes from the card's request and shows at once; the patch loads on its own, and the diff library starts loading when the sheet opens. The sheet takes one history entry (`useSheetHistory`): the system Back closes it with the chat where it was. Requests are shared: a turn's list is asked for once however many components show it, kept while the chat is open, and asked again only after a turn in the project ends or the event stream reconnects; the server reads git without blocking and counts only the turn's files. The desktop card and side panel are unchanged.
- **Chat details** (the chat page's More): View details, Rename, Fork chat, New chat, then Tools and a worktree chat's two copies, then Delete chat in red (confirmed in an action sheet; afterwards the page goes back to the list). View details opens a large grouped sheet (`PhoneChatDetailsSheet`): the chat's title in Title 3, centered, with two `48px` circles under it (Rename, Fork chat). **Where It Works** comes first, because that is what the chat page cannot show: Branch (the worktree's branch, else the project folder's checked-out branch), Source (the worktree's folder, labelled "Source · Worktree", or "Source · Project Folder"), and for a worktree the merge command, each a monospace copy row with Copy; "Copied the …" in green under the card, a red note when the worktree folder is gone; a footnote says whether the chat has a worktree of its own. **Info** below: Project (name), Based On (base branch and short commit, worktree only), Permissions, Host (on a hub), Created and Last Updated as relative times. Rename is a page with one field (17px, Done key) and Save in the title bar; opened from the details it has Back, opened from More it is the sheet's only page; an empty name is refused under the field. History: one entry for the sheet, one for Rename from the details; the system Back walks back, then closes.
- **Pull request.** A chat that has a pull request shows **View PR** above the composer. A chat's pull requests are the ones its transcript shows it created (a `gh pr create` whose output is the PR's URL), the ones opened from a branch it pushed (GitHub's `remote: …/pull/new/<branch>` line after a `git push`), the one on its checked-out branch, and any linked by hand; once found they stay the chat's when its folder moves on (back to `main`), and a URL that only appears in some other output (a `gh pr view`, a query) is not one. They are listed even without a GitHub token, by number and link. With one pull request the pill reads View PR; with several it reads "N PRs" and a tap opens a picker sheet (newest first, `56px` rows: the state's icon, the title in Body, "#number · state · where it came from" in Footnote, a chevron), and a row opens that one's page. The pill: a `44px` pill (`--card` fill, `1px` `--border`, Card shadow) with the state's `20px` icon in its color — Merged in Merged purple (`--merged`), Open in Success, Closed in Destructive, Draft in Muted Stone — and "View PR" in Body. Nothing shows when there is none, while the chat is empty, or on desktop. The server finds it through GitHub's REST API with the host's GitHub token (Settings → GitHub, or `AGENT_DESK_GITHUB_TOKEN`): the pull requests from the branch checked out in the chat's folder, in the repository its `origin` remote names (in `upstream` first for a fork), merged and closed ones included, an open one first. It keeps the answer a minute and asks again when one of the chat's turns ends. No `gh` is needed. A tap pushes the PR page over the chat (`…/s/<id>/pr`, one history entry; the chat stays mounted under it, so its scroll and draft wait): the system Back or the circular Back returns to the chat. The top bar is Back on the left and Open on GitHub (a link icon) and More (Open on GitHub, Copy Link, Copy Branch, Refresh) on the right, the same opaque circles as the chat; once the title scrolls away the bar shows `#<number>` in Headline over a hairline. Under it: the state pill (Subhead on the state's subtle fill), `+` / `−` totals in Success and Destructive, and "N Files" in Muted Stone; the title in Title 2 semibold with `#<number>` in Muted Stone; head → base in Footnote, a long head branch cut in the middle so both ends show. A segmented control (`44px`, Body, the chosen one on Control Fill) switches Overview, Discussion with its count, and Commits with its count. Overview: a card for the state ("PR Merged and Closed", merged by whom with a `28px` GitHub avatar, then "9h ago · date" in Footnote; "PR Closed"; or Open / Draft and the base it waits for), "<login> opened this PR" in Subhead, the description as Markdown at Body folded at `320px` with See More / See Less, a hairline, then the files: "N Files" with Expand All / Collapse All in Accent Blue, and a `48px` disclosure row per file — chevron, `20px` file icon, the name in Body with its folder after it in Footnote Muted Stone, its counts in Subhead, and a `44px` More (Copy Path, View on GitHub). A tap opens the file's diff under the row (one column, wrapping, `13px`, the same view as Changes); the row sticks to the top while the diff scrolls. Files come with their diffs, their pages read in parallel (about two seconds for 666 files; the header already reads the count) and show a hundred at a time with "Show N More Files". Discussion lists comments and reviews oldest first (avatar, login, "approved these changes" in Success or "requested changes" in Destructive, age, Markdown body), with a footnote that line comments are on GitHub. Commits is a card of `56px` rows (avatar, headline in Body, author · short hash · age in Footnote) that open the commit on GitHub. Read-only on GitHub: nothing here comments, reviews, or merges. More → **Remove from Chat** (red, confirmed in an action sheet) takes it off the chat for good; reading the transcript again does not bring it back. Without a token the page shows "Pull request #N" and the repository, why the rest is missing, **Connect GitHub** (blue, opens Settings → GitHub) and **Open on GitHub**.
- **GitHub account** (Settings → GitHub, first group). An Agent Desk account connects its GitHub account once and every host's chats read pull requests with it (on a hub the token stays on the hub and goes to a host only on a request that reads GitHub). With the GitHub App's secret configured, **Connect GitHub** is a blue centered row: one tap sends this window to GitHub (the same window, so an iOS home-screen app keeps its sign-in), GitHub asks to authorize, and the browser comes straight back to Settings → GitHub showing the account; the footer says "You approve it on GitHub and come straight back here." Declined or failed, a red Footnote under the card says why (the address is cleaned so a reload does not repeat it). **Use a Code Instead** stays one row below, for a browser that cannot come back: a page with the code in Title 3 monospace, opened up, and **Copy Code & Open GitHub** (one tap copies it and opens github.com/login/device); "Waiting for GitHub · Ns" in Footnote with a spinner, checked again the moment the page is visible; the page goes back on its own once GitHub confirms. Without the secret the code page is the only way. Connected: the `32px` avatar, the login in Body, "Installed on N accounts" in Footnote, Manage Repositories, and a red Disconnect confirmed in an action sheet. Under it, **Repositories** lists this host's projects' GitHub repositories, the ones the GitHub App is not installed on first: a row per repository (Body name, its projects in Footnote) with Install at the right, which opens the owner's installation (to add the repository) or the App's install page; Installed in Muted Stone otherwise. The list is asked again when the page becomes visible, so coming back from installing on GitHub shows it at once. A GitHub App's token reaches a private repository only where the App is installed, so a chat's pull request in such a repository opens a page that says "Agent Desk can’t see owner/repo yet.", with **Install on owner/repo** (blue) and **Open on GitHub**, and checks again on coming back; the picker row reads "App not installed". A pasted personal token says nothing about installing. On a computer the same, as a settings section with buttons.
- **GitHub host token** (Settings → GitHub → Use a Token Instead; Code Review's Set up GitHub opens Settings → GitHub) is the token pull requests are read with when there is no account link, kept on the host and never sent back to a browser. With none, one row: Add Token, which opens a page with one field (password, monospace, no capitals or corrections, Go) and Connect in the title bar, gray until something is pasted; the server checks the token with GitHub before keeping it, and a refused one reads "GitHub refused this token." in red under the card. The footer links to a fine-grained token already asking for Pull requests: Read, or says a classic token needs `repo`. Connected, the Account card shows the `32px` GitHub avatar, the login in Body and where the token comes from in Footnote, then Replace Token; Disconnect is a red row at the bottom, confirmed in an action sheet. A token from `AGENT_DESK_GITHUB_TOKEN` has neither: it is changed where it is set. Saving or removing one makes every chat look for its pull request again. On a computer it is a settings section with the same rows: the account with Replace and Disconnect, or the field with Connect.
- **Sheets.** Every bottom sheet is one component, `Sheet` (`components/common/Sheet.tsx`), so its margins, controls and corners are set in one place. Opaque fill, `36px` continuous top corners (`--radius-sheet`; `28px` on a wide screen), a `0.35` black scrim, and no grabber: the sheet has one height, and a swipe down, a tap on the scrim, or Escape still closes it. Its margin is iOS's layout margin, `--sheet-inset`: `16px` on a phone, `20px` from the large phones (`414px` wide) up (`px-sheet`, `pl-sheet`… in Tailwind). The title bar sits one margin from the sheet's top and sides: a `44px` circle on the left — Close (✕) by default, on every sheet, pickers included, or Back on a second page — the title in Headline centered on it, and on the right Done (`44px` Signal Blue circle) or the page's own pill (Save, Add, `44px` tall). The circles are drawn at the full `44px` of their target here, not `40px` inside it as in the page bars. A field or a segmented choice that must not scroll away (Search, Start in, Model, New Worktree From) is pinned under the bar, `8px` below it, at the same margin. The content starts at the margin too, so a row's icon or text, a section label, a search field and a grouped card's edge line up under the Close; a row's hairline and its trailing value stop one margin from the right edge, under Done. Rows that pad themselves `12px` for a rounded press wash (Permissions, Model, Work in, Start in) sit in a list padded `12px` less (`px-sheet-list`), so their text keeps the same line.
- **Not on the phone:** no bottom tab bar, no four-grid, and no second copy of the desktop sidebar.

## Do's and Don'ts

### Do:

- **Do** put new work surfaces on the tray as white vessels (`bg-background`, `1px` `--border`, `--radius-surface`), not as tinted panes.
- **Do** keep the desktop composer's controls inside its white card and its context on the tab behind the card's top edge. The phone composers differ, see **Phone**: one card, project and branch inside it, no tab.
- **Do** make small controls pills and keep verb buttons as `10px` rectangles.
- **Do** keep controls at the `ui` step (`14px`) and reserve `13px` for dense content, the composer context line, and `24px` toolbar controls.
- **Do** route neutrals through the ink alpha tokens, and keep `tabular-nums` on every counter.
- **Do** keep the Card Lift on in-flow conversation cards only.

### Don't:

- **Don't** give a single row a block's padding — it makes the whole surface hover.
- **Don't** recess the sidebar or give it its own fill or border; it is the tray.
- **Don't** put shadows on layout vessels, settings cards, code blocks, or the sidebar.
- **Don't** write raw weight numbers in components, or set text below the body weight (`450` on desktop, `400` on phones).
- **Don't** mix radius families on one element (a pill tab with a `10px` close button, a rectangular icon button).
- **Don't** invent `text-*` size names outside the phone text styles; `cn` only knows the ones registered in `lib/utils.ts` and drops unknown names next to color classes. Use the Tailwind steps in the table above, or a phone text style.
- **Don't** tint a single starter suggestion or give avatars arbitrary colors.
- **Don't** dump raw JSON inline; summarize and fold details.
