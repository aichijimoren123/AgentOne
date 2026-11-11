---
name: Agent Desk
description: A quiet, precision monochrome coding workbench with surgical semantic accents.
colors:
  graphite-ink: "#191919"
  slate-secondary: "#525252"
  muted-stone: "#686868"
  paper-canvas: "#ffffff"
  crisp-sheet: "#ffffff"
  recessed-rail: "#ffffff"
  subtle-well: "#f7f7f8"
  composer-well: "#f2f2f3"
  active-pill: "#eaeaea"
  message-bubble: "#efefef"
  hairline-border: "#e6e6e6"
  hairline-subtle: "rgb(0 0 0 / 0.06)"
  scrollbar-thumb: "rgb(0 0 0 / 0.16)"
  scrollbar-thumb-hover: "rgb(0 0 0 / 0.28)"
  input-stroke: "#e2e2e2"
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
  composer: "20px"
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
    padding: "12px 12px 10px 12px"
---

# Design System: Agent Desk

## Overview

**Creative North Star: "The Quiet Workbench"**

Agent Desk is a browser-accessible workspace for running coding agents on your machine. Because developers spend long sessions reading dense Markdown replies, shell outputs, file diffs, and tool execution traces, the chrome itself must stay whisper-quiet, crisp, and immediate.

The visual system pairs an ultra-pure monochrome graphite surface ladder with surgical, high-clarity chromatic signals. Over 95% of every screen consists of paper-white canvas, recessed neutral rails, hairline borders, and graphite typography. Color never appears as random decoration on buttons or starter pills; when Signal Blue, Vermilion Delete, Ready Green, or Approval Amber appears, it communicates an unambiguous state, link, or consequence.

**Key Characteristics:**
- **Pure monochrome foundation:** Pure white canvas and sidebar (`#ffffff`), separated only by hairline borders, and graphite ink (`#191919`).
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
- **Paper Canvas** (`#ffffff`): Main conversation and settings viewport background.
- **Crisp Sheet** (`#ffffff`): Elevated popovers, dialogs, dropdown menus, inputs on muted cards, and outlined row buttons.
- **Rail** (`#ffffff`): Left navigation sidebar, divided from the canvas by a `1px` border instead of a tint.
- **Subtle Well** (`#f7f7f8`): Fenced code blocks, tool-trace output panels, and grouped settings containers.
- **Composer Well** (`#f2f2f3`): Secondary badges and inline code pills.
- **Active Pill** (`#f0f0f1`): Current session or active settings route highlight inside the sidebar.
- **Message Bubble** (`#efefef`): Right-aligned user prompt bubble.
- **Slate Secondary** (`#525252`): Secondary control labels, icons at rest, and workspace paths.
- **Muted Stone** (`#686868`): Timestamps, section headers, placeholders, and helper captions (calibrated to maintain ≥4.9:1 contrast across white and gray surfaces).
- **Hairline Border** (`#e6e6e6`): Default `1px` structural divider, accompanied by subtle (`rgb(0 0 0 / 0.06)`) and strong (`rgb(0 0 0 / 0.14)`) alpha steps.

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
- **Body** (`400`, `14px`, `1.65` line-height): Assistant Markdown prose, user message bubbles, and the composer textarea (`max-width: 768px` column).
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
  - **Active Thread:** `48px` borderless header at top (no bottom divider; it shares the white canvas), scrollable conversation viewport (`max-width: 768px`, `28px` vertical rhythm between turns, `16px`–`24px` horizontal padding), and bottom-docked composer.
  - **Empty New Chat:** Vertically centered focal composition (`max-width: 720px`) pairing workspace/branch context, composer box, and starter pills with balanced breathing room.
  - **Settings View:** Mirrors the `272px` sidebar + scrollable content column (`max-width: 760px`, `36px` vertical spacing between `SettingsGroup` blocks).

## Elevation & Depth

Agent Desk is **flat at rest, lifted in motion**. Static panes—including the sidebar, settings groups, code blocks, error callouts, and composer—never carry drop shadows; they separate from the `#ffffff` canvas through subtle tonal fills (`#f7f7f8`, `#f2f2f3`) and `1px` borders. Shadows are reserved strictly for transient floating layers that overlap content.

### Shadow Vocabulary
- **Floating Control** (`0 1px 2px rgb(0 0 0 / 0.05)`): Scroll-to-bottom pill button and switch thumb.
- **Popover & Menu** (`0 8px 24px -4px rgb(0 0 0 / 0.08), 0 2px 6px -1px rgb(0 0 0 / 0.04)`): Model picker combobox, project switcher, session action menu, and tooltips, always paired with a crisp `1px` border.
- **Modal & Toast** (`0 16px 40px -8px rgb(0 0 0 / 0.14)`): Centered dialogs (`New project`, `Admin confirm`), mobile drawer, and top status toast.

### Named Rules
**The Flat-At-Rest Rule.** Never combine a drop shadow with an inline document container (code block, callout, settings card). Use `--surface-subtle` and `--border-subtle` instead.

## Shapes

Corners follow a concentric scale from tight inner controls to soft outer vessels:
- **Inner Controls & Badges (`6px`):** Compact settings `RowButton`, inline code chips (`5px`), keyboard shortcut kbd tags, and project chips.
- **Interactive Rows & Menus (`8px`):** Sidebar navigation items, dropdown menu items, search inputs, and icon buttons (`32px` height).
- **Code Blocks & Callouts (`10px`):** Fenced Markdown code blocks, Markdown tables, error callouts, and tool approval cards.
- **Grouped Panels & Modals (`12px–14px`):** `SettingsGroup` containers (`12px`) and modal dialogs (`14px`).
- **Composer Vessel (`20px`):** Softly rounded prompt box housing round (`9999px`) attachment and send/stop buttons.

## Components

### Buttons
- **Primary Action:** Graphite Ink fill (`#191919`) with white text (`#ffffff`), `8px` radius (or `9999px` circle for Composer Send/Stop). Disabled state drops to `25%–40%` opacity without shifting layout.
- **Row / Outline Button:** Crisp Sheet fill (`#ffffff`), `1px` border (`--border-strong`), `6px–8px` radius, `28px–32px` height. Hover subtly shifts background to `--surface-hover`.
- **Destructive Action:** Retains neutral outline geometry at rest or in inline confirmation, using Vermilion Delete (`#d4402b`) label text and subtle red wash (`#fef2f2`) on hover so danger is unmistakable without shouting.
- **Icon Button:** `28px–32px` square ghost button (`8px` radius), `--muted-foreground` icon transitioning to `--foreground` with `--surface-hover` fill on hover; always paired with a tooltip (including keyboard shortcut hint where applicable).

### Composer & Starter Chips
- **Composer Box:** `20px` radius white (`#ffffff`) container with a `1px` `--border` that sharpens to `--border-strong` on `:focus-within`. The model trigger inside is a borderless ghost pill (transparent at rest, `--surface-hover` on hover/open).
- **Starter Chips:** Pill-shaped (`9999px`), `32px` height, uniform neutral outline (`#ffffff` fill, `1px` `--border`, `--slate-secondary` text), brightening cleanly on hover. All starter suggestions share equal visual weight.

### Model & Project Pickers
- **Desktop Combobox:** Compact searchable menu (`280px` wide) with a flush, borderless top search bar (`Search models`) and `1px` hairline dividers between model namespaces (`Auto`, `Cursor Models`, `Codex Models`, `Proxy Models`). Rows pair the dark base model title with an inline muted descriptor (`256K`, `latest`) and a clean right-aligned checkmark on the active item. Hovering or arrow-key navigating surfaces a companion detail card beside the menu showing capabilities (`Reasoning · Vision`), context window, max output, and canonical model ID.
- **Mobile Sheet:** Bottom sheet with drag handle and sticky search input, minimum `44px` tap rows.

### Code Blocks, Diffs & Error Callouts
- **Code Blocks:** `--surface-subtle` (`#f7f7f8`) fill with `1px` `--border` and `10px` radius, cleanly distinct from the `#ffffff` page canvas. Language header and hover/focus copy button sit flush inside.
- **Diff Lines:** Added lines use `--success-subtle` (`#f0fdf4`) with `--success` `+` gutter marker; removed lines use `--destructive-subtle` (`#fef2f2`) with `--destructive` `−` gutter marker.
- **Error Callouts:** Neutral, collapsed-by-default `32px` strip (white fill, `1px` `--border`, `8px` radius, muted alert icon) showing the error title and a truncated one-line summary. Clicking expands the full summary and the formatted raw provider JSON. No red tint — errors are a quiet log entry, not an alarm.
- **Tool Confirmation:** Follows shadcn AI Elements `Confirmation`: an outline `Item` (`size="sm"`, `12px` radius, white fill, `1px` `--border`) with a muted tool icon, a one-line question title (`Run <command>?`, command in mono, truncated), a muted description of what approving does (`The command runs in this project.`) with an inline `Details ›` disclosure, and right-aligned `Deny` (outline) / `Approve` (primary) small buttons. The full command, diff, or file preview stays folded until `Details` is opened. Once answered, the card becomes a normal tool trace line.

### Navigation & Session Rows
- **Sidebar Groups:** `11.5px` medium `--muted-stone` headers with `20px` top margin and `6px` bottom margin.
- **Menus:** Dropdown menus (user menu, session `···`, project picker) list items without separator lines; only the floating panel itself carries a hairline ring and shadow.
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
