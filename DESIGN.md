---
name: Agent Desk
description: A quiet, precision monochrome coding workbench with surgical semantic accents.
colors:
  graphite-ink: "#191919"
  slate-secondary: "#525252"
  muted-stone: "#686868"
  paper-canvas: "#f9f9f9"
  crisp-sheet: "#ffffff"
  recessed-rail: "#ededed"
  subtle-well: "#f3f3f4"
  composer-well: "#efefef"
  active-pill: "#dcdcdc"
  message-bubble: "#ececec"
  hairline-border: "#e5e5e5"
  hairline-subtle: "rgb(0 0 0 / 0.06)"
  scrollbar-thumb: "rgb(0 0 0 / 0.16)"
  scrollbar-thumb-hover: "rgb(0 0 0 / 0.28)"
  input-stroke: "#e0e0e0"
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
    fontFamily: "'Geist', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.01em"
  title:
    fontFamily: "'Geist', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "14px"
    fontWeight: 500
    lineHeight: 1.45
  sheet-item:
    fontFamily: "'Geist', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
  body:
    fontFamily: "'Geist', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.65
  ui:
    fontFamily: "'Geist', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "'Geist', -apple-system, BlinkMacSystemFont, sans-serif"
    fontSize: "11.5px"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0.01em"
  mono:
    fontFamily: "'Geist Mono', Menlo, Monaco, monospace"
    fontSize: "12.5px"
    fontWeight: 400
    lineHeight: 1.55
rounded:
  sm: "6px"
  md: "8px"
  lg: "10px"
  xl: "14px"
  composer: "16px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "24px"
  2xl: "36px"
components:
  button-primary:
    backgroundColor: "{colors.graphite-ink}"
    textColor: "{colors.crisp-sheet}"
    typography: "{typography.ui}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  button-outline:
    backgroundColor: "{colors.crisp-sheet}"
    textColor: "{colors.graphite-ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "28px"
  button-destructive:
    backgroundColor: "{colors.crisp-sheet}"
    textColor: "{colors.vermilion-delete}"
    typography: "{typography.ui}"
    rounded: "{rounded.md}"
    padding: "0 10px"
    height: "28px"
  nav-item:
    backgroundColor: "transparent"
    textColor: "{colors.graphite-ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  nav-item-active:
    backgroundColor: "{colors.active-pill}"
    textColor: "{colors.graphite-ink}"
    typography: "{typography.ui}"
    rounded: "{rounded.md}"
    padding: "0 12px"
    height: "32px"
  composer-box:
    backgroundColor: "{colors.crisp-sheet}"
    textColor: "{colors.graphite-ink}"
    typography: "{typography.body}"
    rounded: "{rounded.composer}"
    padding: "10px 10px 8px 10px"
---

# Design System: Agent Desk

## Overview

**Creative North Star: "The Quiet Workbench"**

Agent Desk is a browser-accessible workspace for running coding agents on your machine. Because developers spend long sessions reading dense Markdown replies, shell outputs, file diffs, and tool execution traces, the chrome itself must stay whisper-quiet, crisp, and immediate.

The visual system pairs a recessed monochrome graphite surface ladder with surgical, high-clarity chromatic signals. Over 95% of every screen consists of soft off-white canvas (`#f9f9f9`), recessed neutral rails (`#ededed`), crisp white interactive vessels (`#ffffff`), hairline borders, and graphite typography. Color never appears as random decoration on buttons or starter pills; when Signal Blue, Vermilion Delete, Ready Green, or Approval Amber appears, it communicates an unambiguous state, link, or consequence.

**Key Characteristics:**
- **Layered monochrome foundation:** Soft off-white main canvas (`#f9f9f9`), distinctly recessed sidebar (`#ededed` with `#dcdcdc` divider and active pill), crisp white composer and cards (`#ffffff`), and graphite ink (`#191919`).
- **Intentional chromatic signals:** Electric Signal Blue (`#2563eb`) for links, active pulses, and identity highlights; Vermilion (`#d4402b`) for destructive actions and errors; Ready Green (`#16a34a`) and Approval Amber (`#d97706`) strictly for operational status and diffs.
- **Tonal layering at rest:** Zero drop shadows on static layout containers; hierarchy comes from subtle surface steps and `1px` borders.
- **Compact desktop precision, thumb-ready mobile:** `13px` UI chrome, `14px` reading measure, and adaptive bottom sheets on narrow viewports.

## Colors

Pure, neutral graphite surfaces carry the structure, while crisp semantic accents punctuate interactive links, live agent status, diffs, and destructive operations.

### Primary
- **Graphite Ink** (`#191919`): Primary foreground text, primary action buttons (Send, Approve, Save), and brand mark fill.
- **Signal Blue** (`#2563eb`): Interactive hyperlinks in Markdown, active working-session pulse dots, focus accents, and paired-device identity tint (`#eff6ff` wash).
- **Selection Tint** (`#dbeafe`): Crisp blue text-selection highlight across transcripts and code blocks.

### Secondary
- **Vermilion Delete** (`#d4402b`): Destructive actions (Unpair, Revoke, Remove key, Delete chat), error alerts, failed tool traces, and removed diff lines (`#fef2f2` wash).
- **Ready Green** (`#16a34a`): Configured provider dots, active model toggles, and added diff lines (`#f0fdf4` wash).
- **Approval Amber** (`#d97706`): Pending tool-approval status dots and remote admin verification badges (`#fffbeb` wash).

### Neutral
- **Paper Canvas** (`#f9f9f9`): Main conversation and settings viewport background, eliminating pure-white glare while letting elevated white vessels pop cleanly.
- **Crisp Sheet** (`#ffffff`): Elevated composer box, settings group cards, popovers, dialogs, dropdown menus, inputs, and outlined row buttons.
- **Recessed Rail** (`#ededed`): Left navigation sidebar, stepped clearly behind the `#f9f9f9` canvas and separated by a `1px` `#dcdcdc` border.
- **Subtle Well** (`#f3f3f4`): Fenced code blocks and tool-trace output panels recessed below `#f9f9f9` canvas.
- **Composer Well** (`#efefef`): Inline code pills and muted callout fills.
- **Active Pill** (`#dcdcdc`): Current session or active settings route highlight inside the `#ededed` sidebar, paired with `#ececec` secondary fills inside white vessels.
- **Message Bubble** (`#ececec`): Right-aligned user prompt bubble.
- **Slate Secondary** (`#525252`): Secondary control labels, icons at rest, and workspace paths.
- **Muted Stone** (`#686868`): Timestamps, section headers, placeholders, and helper captions (calibrated to maintain ≥4.9:1 contrast across off-white and gray surfaces).
- **Hairline Border** (`#e5e5e5`): Default `1px` structural divider, accompanied by subtle (`rgb(0 0 0 / 0.06)`) and strong (`rgb(0 0 0 / 0.14)`) alpha steps.

### Named Rules
**The Earned Chroma Rule.** Never assign decorative hues (such as arbitrary green starter pills or unrelated purple avatars) to peer UI controls. Every chromatic pixel must denote a link/active signal (Signal Blue), a destructive/error state (Vermilion), a ready/added state (Ready Green), or a pending human gate (Approval Amber).

**The Tokenized Alpha Rule.** Do not scatter ad-hoc `bg-black/[0.035]` or `border-black/[0.07]` utilities across components. All translucent hover states and hairline borders route through `--surface-hover`, `--surface-active`, `--border-subtle`, `--border`, and `--border-strong`.

## Typography

**Display / Body Font:** System UI Sans (`-apple-system, BlinkMacSystemFont, "Inter", sans-serif`)
**Label / Mono Font:** System Monospace (`Menlo, Monaco, "SF Mono", "Courier New", monospace`)

**Character:** Native, razor-sharp, and unpretentious. UI chrome stays compact at `13px` so sidebars and tool traces remain dense and scannable, while assistant prose steps up to `14px` with generous `1.65` leading for effortless long-form reading.

### Hierarchy
- **Headline** (`600` / `500`, `16px`, `1.35` line-height): Page-level titles (`General`, `Models`, `Devices`) and modal headers.
- **Title** (`500`, `14px`, `1.45` line-height): Conversation header title, approval card prompts, and Markdown subheadings.
- **Body** (`400`, `14px`, `1.65` line-height): Assistant Markdown prose, user message bubbles, and the composer textarea (`max-width: 704px` column).
- **UI Chrome** (`400`, `13px`, `1.5` line-height): Sidebar items, dropdown options, settings rows, buttons, and tool-trace lines.
- **Section Label** (`500`, `11.5px`, `1.4` line-height, `0.01em` tracking): Sidebar group headings (`Today`, `Last 30 Days`) and settings group labels—distinctly smaller than `13px` list items so hierarchy is unmistakable.
- **Monospace** (`400`, `12px–12.5px`, `1.55` line-height): Code blocks, shell commands, git branch names, file paths, and one-time pairing codes.

### Named Rules
**The Tabular Time Rule.** Every relative timestamp (`57m`), elapsed counter (`12s`), and model count (`156 models`) uses `font-variant-numeric: tabular-nums` so columns never jitter as numbers tick.

**The Monospace Discipline Rule.** Monospace is reserved strictly for code, shell commands, git branches, file system paths, and verification codes—never as a stylistic gimmick for ordinary UI labels.

## Layout

Agent Desk uses a persistent two-column desktop shell (`100dvh`, `overflow-hidden`):
- **Left Sidebar (`272px` fixed width on `≥768px`):** Houses brand header, primary `New Chat` action, collapsible session search, recency-grouped sessions (projects are picked and created from the new-chat composer, not the sidebar), and the paired-device footer. Collapses cleanly via header toggle or keyboard shortcut (`⌘B`), and converts into an overlay drawer on viewports `<768px`.
- **Main Stage (`flex-1`):**
  - **Active Thread:** `48px` borderless header at top (no bottom divider; it shares the `#f9f9f9` canvas), scrollable conversation viewport (`max-width: 704px`, `28px` vertical rhythm between turns, `16px` horizontal padding), and bottom-docked composer aligned to the reading column (`672px` content width) with a default 2-row (`44px`) textarea height.
  - **Empty New Chat:** Vertically centered focal composition (`max-width: 640px`, `608px` composer width) pairing workspace/branch context, 2-row composer box, and starter pills with balanced breathing room.
  - **Settings View:** Mirrors the `272px` sidebar + scrollable content column (`max-width: 760px`, `36px` vertical spacing between `SettingsGroup` blocks).

## Elevation & Depth

Agent Desk is **flat at rest, lifted in motion**. Static panes—including the sidebar, settings groups, code blocks, error callouts, and composer—never carry drop shadows; they separate through intentional tonal steps (`#ededed` rail → `#f9f9f9` canvas → `#ffffff` cards/composer, with `#f3f3f4` recessed code wells) and `1px` borders. Shadows are reserved strictly for transient floating layers that overlap content.

### Shadow Vocabulary
- **Floating Control** (`0 1px 2px rgb(0 0 0 / 0.05)`): Scroll-to-bottom pill button and switch thumb.
- **Popover & Menu** (`0 8px 24px -4px rgb(0 0 0 / 0.08), 0 2px 6px -1px rgb(0 0 0 / 0.04)`): Model picker combobox, project switcher, session action menu, and tooltips, always paired with a crisp `1px` border.
- **Modal & Toast** (`0 16px 40px -8px rgb(0 0 0 / 0.14)`): Centered dialogs (`New project`, `Admin confirm`), mobile drawer, and top status toast.

### Named Rules
**The Flat-At-Rest Rule.** Never combine a drop shadow with an inline document container (code block, callout, settings card). Use `--surface-subtle` and `--border-subtle` instead.

## Shapes

Corners follow a concentric scale from tight inner controls to soft outer vessels:
- **Inner Controls & Badges (`6px`):** Compact settings `RowButton`, inline code chips (`5px`), keyboard shortcut kbd tags, and project chips.
- **Interactive Rows & Menu Items (`8px`):** Sidebar navigation items, rows inside any popover, and icon buttons (`32px` height).
- **Code Blocks & Callouts (`10px`):** Fenced Markdown code blocks, Markdown tables, error callouts, and tool approval cards.
- **Grouped Panels (`14px`):** `SettingsGroup` containers.
- **Composer Vessel (`16px`):** Softly rounded crisp-white prompt box housing compact `24px` round (`9999px`) attachment, model, and send/stop controls.

### Radius Tokens (must use)
Inputs and popovers never pick a radius by hand; they use these tokens from `apps/web/src/index.css`, written as `rounded-(--token)` so `cn` can still merge overrides:
- **`--radius-input` (`10px`):** every text field — `Input`, `Textarea`, `InputGroup` (including the `40px` mobile sheet search), native `select`, inline rename. Same radius as the default `32px` button so fields and buttons line up in a row.
- **`--radius-composer` (`16px`):** the chat Composer box only. It is the single input that is allowed to be rounder.
- **`--radius-popover` (`14px`):** every floating surface — dropdown menus (user, session `···`, project, approval mode, Composer `+`), the model picker and its detail card, the slash menu, and modal dialogs. Popover padding is `6px` (`p-1.5`).
- **`--radius-popover-item` (`8px`):** rows inside a popover (`14px − 6px` padding, so corners stay concentric). Do not set a different radius on menu items.
- **Exceptions:** tooltips stay `8px` (`rounded-md`, they are labels, not panels); the mobile bottom sheet keeps its `20px` top corners.

## Components

### Buttons
- **Primary Action:** Graphite Ink fill (`#191919`) with white text (`#ffffff`), `8px` radius (or `9999px` circle for Composer Send/Stop). Disabled state drops to `25%–40%` opacity without shifting layout.
- **Row / Outline Button:** Crisp Sheet fill (`#ffffff`), `1px` border (`--border-strong`), `6px–8px` radius, `28px–32px` height. Hover subtly shifts background to `--surface-hover`.
- **Destructive Action:** Retains neutral outline geometry at rest or in inline confirmation, using Vermilion Delete (`#d4402b`) label text and subtle red wash (`#fef2f2`) on hover so danger is unmistakable without shouting.
- **Icon Button:** `28px–32px` square ghost button (`8px` radius), `--muted-foreground` icon transitioning to `--foreground` with `--surface-hover` fill on hover; always paired with a tooltip (including keyboard shortcut hint where applicable).

### Composer & Starter Chips
- **Composer Box:** `16px` radius white (`#ffffff`) container resting on the `#f9f9f9` canvas with a `1px` `--border` that sharpens to `--border-strong` on `:focus-within`. Inside its bottom action bar, the `+` attachment/command button (`24px` circle, `--secondary` `#ececec` fill, `14px` icon), the model trigger (`24px` pill, subtle `--secondary` fill), and the Send/Stop button (`24px` circle, `--primary` `#191919` fill, `14px` arrow / `10px` stop square) share a unified compact `24px` height scale.
- **Starter Chips:** Pill-shaped (`9999px`), `28px` height, uniform neutral outline (canvas-transparent at rest with `1px` `--border` and `--slate-secondary` text, lifting to `#ffffff` on hover). All starter suggestions share equal visual weight.

### Model & Project Pickers
- **Desktop Combobox:** Compact searchable menu (`280px` wide) with a flush, borderless top search bar (`Search models`) and `1px` hairline dividers between model namespaces (`Auto`, `Cursor Models`, `Codex Models`, `Proxy Models`). Rows pair the dark base model title with an inline muted descriptor (`256K`, `latest`) and a clean right-aligned checkmark on the active item. Hovering or arrow-key navigating surfaces a companion detail card beside the menu showing capabilities (`Reasoning · Vision`), context window, max output, and canonical model ID.
- **Mobile Sheet:** Bottom sheet with drag handle and sticky search input, minimum `44px` tap rows.

### Code Blocks, Diffs & Error Callouts
- **Code Blocks:** `--surface-subtle` (`#f3f3f4`) fill with `1px` `--border` and `10px` radius, cleanly recessed from the `#f9f9f9` page canvas. Language header and hover/focus copy button sit flush inside.
- **Diff Lines:** Added lines use `--success-subtle` (`#f0fdf4`) with `--success` `+` gutter marker; removed lines use `--destructive-subtle` (`#fef2f2`) with `--destructive` `−` gutter marker.
- **Error Callouts:** Neutral, collapsed-by-default `32px` strip (white fill, `1px` `--border`, `8px` radius, muted alert icon) showing the error title and a truncated one-line summary. Clicking expands the full summary and the formatted raw provider JSON. No red tint — errors are a quiet log entry, not an alarm.
- **Turn Trace:** Text-only lines, no icons or spinners. A live turn folds under one `Working for …` header (settles to `Worked for …`); expanded, it lists the tool lines and commentary, ending with a shimmering `Thinking` line while the agent is between steps. Running state is the title shimmer alone.
- **Tool Confirmation:** Follows shadcn AI Elements `Confirmation`: an outline `Item` (`size="sm"`, `12px` radius, white fill, `1px` `--border`) with a muted tool icon, a one-line question title (`Run <command>?`, command in mono, truncated), a muted description of what approving does (`The command runs in this project.`) with an inline `Details ›` disclosure, and right-aligned `Deny` (outline) / `Approve` (primary) small buttons. The full command, diff, or file preview stays folded until `Details` is opened. Once answered, the card becomes a normal tool trace line.

### Navigation & Session Rows
- **Sidebar Groups:** `11.5px` medium `--muted-stone` headers with `20px` top margin and `6px` bottom margin.
- **Menus:** Dropdown menus (user menu, session `···`, project picker) list items without separator lines; only the floating panel itself carries a hairline ring and shadow.
- **Transcript Outline:** At `lg`+ with two or more questions, a quiet rail of short `1.5px` bars sits at the left edge of the conversation, one per user message; the turn being read is darker and slightly longer. Hovering or focusing a bar opens a `280px` hover card (popover tokens) beside that bar with just that exchange: the question (up to three lines, medium) and the start of its reply (up to three muted lines). Moving along the rail swaps the card; clicking a bar scrolls there smoothly.
- **Session Items:** `32px` tall `8px`-radius rows. Idle sessions show clean title + tabular age (`57m`) without misleading unread dots; active `working` sessions show a pulsing Signal Blue (`#2563eb`) dot; hovering reveals a quiet `···` menu for inline rename and delete.

## Do's and Don'ts

### Do:
- **Do** use Signal Blue (`#2563eb`) for hyperlinks, live working indicators, and subtle identity accents, and Vermilion (`#d4402b`) for destructive actions and error states.
- **Do** route all neutral backgrounds and borders through semantic CSS custom properties (`--surface-subtle`, `--surface-hover`, `--border-subtle`, `--border`, `--border-strong`).
- **Do** keep UI chrome at `13px` and conversation reading prose at `14px` / `1.65` line-height with `tabular-nums` on all counters and timestamps.
- **Do** provide search filtering whenever a picker can exceed 10 items (such as the 150+ model selector) on both desktop and mobile.

### Don't:
- **Don't** tint a single starter suggestion green or assign arbitrary rainbow colors to avatars and badges without semantic meaning.
- **Don't** dump raw JSON API payloads inline as plain assistant paragraphs; summarize the error and fold technical details.
- **Don't** place static gray dots next to settled chat sessions (which mimic unread indicators) or match group heading font size (`11.5px`) to list item font size (`13px`).
- **Don't** add drop shadows to static in-page cards, code blocks, or the sidebar.
