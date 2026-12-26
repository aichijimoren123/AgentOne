/**
 * The components a ```ui fence may use, and how their attributes are checked
 * (docs/plan/intelligent-ui.md §4). Plain data with no React, so the server can generate the skill
 * from it and the web renders from it.
 *
 * Checking is lenient: a missing or wrong attribute falls back to its default and is noted in `issues`,
 * an unknown attribute is dropped, an unknown component is kept as a placeholder with its children.
 * The model never gets an error for a small slip; the reader sees the closest sensible thing.
 */
import type { UiNode, UiValue } from './parse'

// ── attribute specs ───────────────────────────────────────────

export type PropSpec =
  | { kind: 'text'; required?: boolean; default?: string; doc?: string }
  | { kind: 'number'; required?: boolean; default?: number; min?: number; max?: number; doc?: string }
  | { kind: 'boolean'; default?: boolean; doc?: string }
  | { kind: 'enum'; values: readonly string[]; required?: boolean; default?: string; doc?: string }
  | { kind: 'list'; of: PropSpec; required?: boolean; max?: number; doc?: string }
  | { kind: 'object'; fields: Record<string, PropSpec>; required?: boolean; doc?: string }
  /** An object with any keys, all of one kind (a chart row: `{ x: 'Mon', build: 41, test: 12 }`). */
  | { kind: 'record'; of: PropSpec; required?: boolean; doc?: string }
  /** The first spec that accepts the value. */
  | { kind: 'oneOf'; options: readonly PropSpec[]; required?: boolean; doc?: string }

/**
 * What a component may hold:
 * - `none`: nothing (children are dropped).
 * - `inline`: text, read as inline Markdown, and file links in it.
 * - `block`: any components, and text as a paragraph.
 * - `{ only }`: just these components (`Tabs` holds `Tab`).
 */
export type ChildrenSpec = 'none' | 'inline' | 'block' | { only: readonly string[] }

export type ComponentSpec = {
  name: string
  /** One line for the skill: what it is for. */
  summary: string
  props: Record<string, PropSpec>
  children: ChildrenSpec
  /** Only valid inside these components (`Tab` inside `Tabs`). */
  parents?: readonly string[]
  /** In the catalog but not drawn yet: it shows as unsupported, and the skill does not mention it. */
  planned?: true
  /** A short example for the skill; must parse and validate without issues (tested). */
  example: string
}

const text = (doc?: string, extra: { required?: boolean; default?: string } = {}): PropSpec => ({
  kind: 'text',
  doc,
  ...extra,
})
const oneOfEnum = (values: readonly string[], fallback: string, doc?: string): PropSpec => ({
  kind: 'enum',
  values,
  default: fallback,
  doc,
})

const GAP = oneOfEnum(['sm', 'md', 'lg'], 'md', 'Space between items.')
const TONE = ['neutral', 'good', 'warn', 'bad', 'info'] as const

// ── catalog ───────────────────────────────────────────────────

export const UI_COMPONENTS: readonly ComponentSpec[] = [
  {
    name: 'Card',
    summary: 'A bordered card. The whole block already sits in one; use Card to group a section inside it.',
    props: { title: text('Heading at the top.'), subtitle: text('Muted line under the title.') },
    children: 'block',
    example: '<Card title="Build">\n  <Text>Passed in 41s.</Text>\n</Card>',
  },
  {
    name: 'Stack',
    summary: 'Items top to bottom.',
    props: { gap: GAP },
    children: 'block',
    example: '<Stack gap="sm">\n  <Text>One</Text>\n  <Text>Two</Text>\n</Stack>',
  },
  {
    name: 'Row',
    summary: 'Items side by side, equal width; on a phone they wrap or stack.',
    props: { gap: GAP, wrap: { kind: 'boolean', default: true, doc: 'Wrap to the next line when narrow.' } },
    children: 'block',
    example: '<Row>\n  <Stat label="Pass" value="128" />\n  <Stat label="Fail" value="0" />\n</Row>',
  },
  {
    name: 'Grid',
    summary: 'An even grid; at most two columns on a phone.',
    props: { cols: { kind: 'number', default: 2, min: 1, max: 4, doc: 'Columns, 1 to 4.' }, gap: GAP },
    children: 'block',
    example:
      '<Grid cols={3}>\n  <Stat label="A" value="1" />\n  <Stat label="B" value="2" />\n  <Stat label="C" value="3" />\n</Grid>',
  },
  {
    name: 'Heading',
    summary: 'A small heading inside the block.',
    props: { level: { kind: 'number', default: 2, min: 1, max: 3, doc: '1 to 3.' } },
    children: 'inline',
    example: '<Heading>Results</Heading>',
  },
  {
    name: 'Text',
    summary: 'A paragraph; inline Markdown (bold, `code`, links) works inside.',
    props: {
      tone: oneOfEnum(['default', 'muted'], 'default'),
      size: oneOfEnum(['sm', 'md'], 'md'),
    },
    children: 'inline',
    example: '<Text tone="muted">Measured on **main**.</Text>',
  },
  {
    name: 'Stat',
    summary: 'One headline number with a label and an optional change.',
    props: {
      label: text('What it measures.', { required: true }),
      value: text('The number, formatted.', { required: true }),
      delta: text('Change, e.g. "+12" or "-18%".'),
      tone: oneOfEnum(['neutral', 'good', 'bad'], 'neutral', 'Colors the change.'),
    },
    children: 'none',
    example: '<Stat label="Duration" value="41s" delta="-18%" tone="good" />',
  },
  {
    name: 'Badge',
    summary: 'A short status pill.',
    props: { tone: oneOfEnum(TONE, 'neutral') },
    children: 'inline',
    example: '<Badge tone="good">Passing</Badge>',
  },
  {
    name: 'Table',
    summary: 'Rows and columns, with aligned numbers and sideways scrolling.',
    props: {
      columns: { kind: 'list', of: { kind: 'text' }, required: true, max: 12, doc: 'Column titles.' },
      rows: {
        kind: 'list',
        of: { kind: 'list', of: { kind: 'text' }, max: 12 },
        required: true,
        max: 200,
        doc: 'One list of cells per row.',
      },
      align: {
        kind: 'list',
        of: { kind: 'enum', values: ['left', 'right', 'center'], default: 'left' },
        max: 12,
        doc: 'Per column; numbers read best "right".',
      },
    },
    children: 'none',
    example:
      '<Table columns={["Suite", "Tests", "Time"]} align={["left", "right", "right"]}\n  rows={[["web", 401, "11s"], ["server", 475, "85s"]]} />',
  },
  {
    name: 'Chart',
    summary:
      'A bar chart to compare amounts, a line or area for a trend. Each row of data is one x value with one number per series.',
    props: {
      type: oneOfEnum(['bar', 'line', 'area'], 'bar'),
      data: {
        kind: 'list',
        of: { kind: 'record', of: { kind: 'oneOf', options: [{ kind: 'number' }, { kind: 'text' }] } },
        required: true,
        max: 500,
        doc: 'Rows like { x: "Mon", build: 41 }; every key but x is a series, named by its key. Up to 5 series.',
      },
      x: text('The key that holds the x value.', { default: 'x' }),
      unit: text('Suffix for values, e.g. "ms".'),
      title: text(),
    },
    children: 'none',
    example:
      '<Chart type="line" unit="s" data={[{ x: "v1", time: 52 }, { x: "v2", time: 47 }, { x: "v3", time: 41 }]} />',
  },
  {
    name: 'Progress',
    summary: 'A progress bar.',
    props: {
      value: { kind: 'number', required: true, min: 0, doc: 'Done so far.' },
      max: { kind: 'number', default: 100, min: 0 },
      label: text(),
    },
    children: 'none',
    example: '<Progress label="Migrated" value={34} max={50} />',
  },
  {
    name: 'Steps',
    summary: 'A checklist or sequence of steps with their state.',
    props: {
      items: {
        kind: 'list',
        required: true,
        max: 50,
        of: {
          kind: 'object',
          fields: {
            title: text(undefined, { required: true }),
            status: oneOfEnum(['done', 'active', 'todo', 'failed', 'skipped'], 'todo'),
            note: text(),
          },
        },
      },
    },
    children: 'none',
    example:
      '<Steps items={[\n  { title: "Parse", status: "done" },\n  { title: "Render", status: "active", note: "2 of 5" },\n  { title: "Ship", status: "todo" }\n]} />',
  },
  {
    name: 'Callout',
    summary: 'A highlighted note: a caveat, warning, or the bottom line.',
    props: { tone: oneOfEnum(['info', 'good', 'warn', 'bad'], 'info'), title: text() },
    children: 'block',
    example: '<Callout tone="warn" title="Heads up">Two tests are flaky on CI.</Callout>',
  },
  {
    name: 'Tabs',
    summary: 'Switches between a few views of the same thing.',
    props: {},
    children: { only: ['Tab'] },
    example:
      '<Tabs>\n  <Tab label="Web"><Text>401 tests</Text></Tab>\n  <Tab label="Server"><Text>475 tests</Text></Tab>\n</Tabs>',
  },
  {
    name: 'Tab',
    summary: 'One view inside Tabs.',
    props: { label: text('The tab title.', { required: true }) },
    children: 'block',
    parents: ['Tabs'],
    example: '<Tabs>\n  <Tab label="Summary"><Text>All green.</Text></Tab>\n</Tabs>',
  },
  {
    name: 'Compare',
    summary: 'Two or three options side by side; stacked on a phone.',
    props: {},
    children: { only: ['Option'] },
    example:
      '<Compare>\n  <Option title="SQLite" recommended><Text>Zero setup.</Text></Option>\n  <Option title="Postgres"><Text>Scales out.</Text></Option>\n</Compare>',
  },
  {
    name: 'Option',
    summary: 'One option inside Compare.',
    props: {
      title: text(undefined, { required: true }),
      recommended: { kind: 'boolean', default: false, doc: 'Puts a check mark on the one you suggest; at most one.' },
    },
    children: 'block',
    parents: ['Compare'],
    example: '<Compare>\n  <Option title="Keep"><Text>No work.</Text></Option>\n</Compare>',
  },
  {
    name: 'FileLink',
    summary:
      'A file in the workspace; opens it beside the chat. May sit in a line of text. The text inside is its label; without one it shows the file name.',
    props: {
      path: text('Relative to the workspace.', { required: true }),
      line: { kind: 'number', min: 1, doc: 'Line to show.' },
    },
    children: 'inline',
    example: '<FileLink path="src/app.ts" line={42} />',
  },
  {
    name: 'Choice',
    summary: 'Buttons for a decision the user has to make; a tap sends that option’s text as their next message.',
    props: {
      options: {
        kind: 'list',
        of: { kind: 'text' },
        required: true,
        max: 6,
        doc: 'Two to 6 short replies, plain text.',
      },
      prompt: text('A question above the buttons.'),
    },
    children: 'none',
    example: '<Choice prompt="Next?" options={["Merge to main", "Run lint first"]} />',
  },
  {
    name: 'Divider',
    summary: 'A thin line between sections.',
    props: {},
    children: 'none',
    example: '<Divider />',
  },
]

const BY_NAME = new Map(UI_COMPONENTS.map((spec) => [spec.name, spec]))

export function componentSpec(name: string): ComponentSpec | undefined {
  return BY_NAME.get(name)
}

// ── checking values ───────────────────────────────────────────

/** Why a value did not fit; the caller turns it into an issue. */
type Checked = { ok: true; value: unknown } | { ok: false; reason: string }

function describe(value: UiValue): string {
  if (value === null) return 'null'
  if (Array.isArray(value)) return 'a list'
  return typeof value === 'object' ? 'an object' : JSON.stringify(value)
}

/** The value a spec gives when its attribute is absent; `undefined` for none. */
function defaultOf(spec: PropSpec): unknown {
  return 'default' in spec ? spec.default : undefined
}

function check(spec: PropSpec, value: UiValue, issues: string[], at: string): Checked {
  switch (spec.kind) {
    case 'text':
      if (typeof value === 'string') return { ok: true, value }
      if (typeof value === 'number' || typeof value === 'boolean') return { ok: true, value: String(value) }
      return { ok: false, reason: `expected text, got ${describe(value)}` }
    case 'number': {
      const n = typeof value === 'string' && value.trim() !== '' ? Number(value.replace(/,/g, '')) : value
      if (typeof n !== 'number' || !Number.isFinite(n)) {
        return { ok: false, reason: `expected a number, got ${describe(value)}` }
      }
      const clamped = Math.min(spec.max ?? Infinity, Math.max(spec.min ?? -Infinity, n))
      if (clamped !== n) issues.push(`${at}: ${n} is out of range; used ${clamped}`)
      return { ok: true, value: clamped }
    }
    case 'boolean':
      if (typeof value === 'boolean') return { ok: true, value }
      if (value === 'true' || value === 'false') return { ok: true, value: value === 'true' }
      return { ok: false, reason: `expected true or false, got ${describe(value)}` }
    case 'enum':
      if (typeof value === 'string' && spec.values.includes(value)) return { ok: true, value }
      return { ok: false, reason: `expected one of ${spec.values.join(', ')}, got ${describe(value)}` }
    case 'list': {
      if (!Array.isArray(value)) return { ok: false, reason: `expected a list, got ${describe(value)}` }
      let items = value
      if (spec.max !== undefined && items.length > spec.max) {
        issues.push(`${at}: ${items.length} items, kept the first ${spec.max}`)
        items = items.slice(0, spec.max)
      }
      const out: unknown[] = []
      items.forEach((item, index) => {
        const result = check(spec.of, item, issues, `${at}[${index}]`)
        if (result.ok) out.push(result.value)
        else issues.push(`${at}[${index}]: ${result.reason}; dropped`)
      })
      return { ok: true, value: out }
    }
    case 'object': {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return { ok: false, reason: `expected an object, got ${describe(value)}` }
      }
      return { ok: true, value: checkFields(spec.fields, value, issues, at) }
    }
    case 'record': {
      if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        return { ok: false, reason: `expected an object, got ${describe(value)}` }
      }
      const out: Record<string, unknown> = {}
      for (const [key, item] of Object.entries(value)) {
        const result = check(spec.of, item, issues, `${at}.${key}`)
        if (result.ok) out[key] = result.value
        else issues.push(`${at}.${key}: ${result.reason}; dropped`)
      }
      return { ok: true, value: out }
    }
    case 'oneOf': {
      for (const option of spec.options) {
        // Text only turns into a number when nothing is lost: "2" does, a version like "1.10" or an id "007" does not.
        if (option.kind === 'number' && typeof value === 'string' && String(Number(value)) !== value) continue
        const result = check(option, value, [], at)
        if (result.ok) return result
      }
      return { ok: false, reason: `unexpected ${describe(value)}` }
    }
  }
}

const hasOwn = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key)

function checkFields(
  fields: Record<string, PropSpec>,
  given: Record<string, UiValue>,
  issues: string[],
  at: string,
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  for (const [name, spec] of Object.entries(fields)) {
    const where = at ? `${at}.${name}` : name
    const value = hasOwn(given, name) ? given[name] : undefined
    if (value === undefined) {
      if ('required' in spec && spec.required) issues.push(`${where}: missing`)
      const fallback = defaultOf(spec)
      if (fallback !== undefined) out[name] = fallback
      continue
    }
    const result = check(spec, value, issues, where)
    if (result.ok) {
      out[name] = result.value
    } else {
      const fallback = defaultOf(spec)
      issues.push(`${where}: ${result.reason}${fallback !== undefined ? `; used ${JSON.stringify(fallback)}` : ''}`)
      if (fallback !== undefined) out[name] = fallback
    }
  }
  for (const name of Object.keys(given)) {
    if (!hasOwn(fields, name)) issues.push(`${at ? `${at}.` : ''}${name}: unknown attribute; ignored`)
  }
  return out
}

// ── checking the tree ─────────────────────────────────────────

export type UiResolved =
  | {
      kind: 'component'
      name: string
      key: string
      props: Record<string, unknown>
      children: UiResolved[]
      /** False while its closing tag has not streamed in yet. */
      closed: boolean
      /** Where the source first had it (see `UiElement.offset`). */
      offset: number
      issues: string[]
    }
  | { kind: 'text'; key: string; value: string; offset: number }
  /** A name the catalog does not have; its children still render. */
  | { kind: 'unknown'; name: string; key: string; children: UiResolved[]; closed: boolean; offset: number }

/** Checks a parsed tree against the catalog. Never fails; problems are kept on the nodes as `issues`. */
export function resolveUi(nodes: readonly UiNode[], parent: string | null = null): UiResolved[] {
  return nodes.map((node) => resolveNode(node, parent)).filter((node): node is UiResolved => node !== null)
}

function resolveNode(node: UiNode, parent: string | null): UiResolved | null {
  if (node.type === 'text') return { kind: 'text', key: node.key, value: node.value, offset: node.offset }
  const spec = componentSpec(node.name)
  if (!spec) {
    return {
      kind: 'unknown',
      name: node.name,
      key: node.key,
      children: resolveUi(node.children, node.name),
      closed: node.closed,
      offset: node.offset,
    }
  }

  const issues: string[] = []
  if (spec.parents && (parent === null || !spec.parents.includes(parent))) {
    issues.push(`belongs inside ${spec.parents.map((name) => `<${name}>`).join(' or ')}`)
  }
  const props = checkFields(spec.props, node.props, issues, '')

  const children: UiResolved[] = []
  for (const child of resolveUi(node.children, node.name)) {
    const allowed = childAllowed(spec.children, child)
    if (allowed) children.push(child)
    else issues.push(`${describeChild(child)} is not allowed inside <${spec.name}>; dropped`)
  }

  return {
    kind: 'component',
    name: spec.name,
    key: node.key,
    props,
    children,
    closed: node.closed,
    offset: node.offset,
    issues,
  }
}

function childAllowed(rule: ChildrenSpec, child: UiResolved): boolean {
  if (rule === 'none') return false
  if (rule === 'inline') return child.kind === 'text' || child.name === 'FileLink'
  if (rule === 'block') return true
  // Whitespace was already dropped by the parser, so text here is real text in the wrong place.
  return child.kind !== 'text' && rule.only.includes(child.name)
}

function describeChild(child: UiResolved): string {
  return child.kind === 'text' ? 'Text' : `<${child.name}>`
}

/** Every issue in a resolved tree, for the Source view and dev warnings. */
export function collectIssues(nodes: readonly UiResolved[]): string[] {
  const out: string[] = []
  const walk = (list: readonly UiResolved[]) => {
    for (const node of list) {
      if (node.kind === 'text') continue
      if (node.kind === 'unknown') {
        out.push(`<${node.name}>: unknown component`)
      } else {
        for (const issue of node.issues) out.push(`<${node.name}> ${issue}`)
      }
      walk(node.children)
    }
  }
  walk(nodes)
  return out
}

// ── streaming ─────────────────────────────────────────────────

const filled = (value: unknown) => (Array.isArray(value) ? value.length > 0 : value !== undefined && value !== '')

/** Whether a component draws something of its own, before any child: a number, a title, a line. */
function drawsItself(node: UiResolved & { kind: 'component' }): boolean {
  const spec = componentSpec(node.name)
  if (spec?.children === 'none') {
    const required = Object.entries(spec.props).filter(([, prop]) => 'required' in prop && prop.required)
    return required.length === 0 || required.some(([name]) => filled(node.props[name]))
  }
  return ['title', 'subtitle', 'label', 'path'].some((name) => filled(node.props[name]))
}

/** Where the first thing a reader can see is complete in the source; null when there is none (`<Row><Card>`). */
export function firstVisibleOffset(nodes: readonly UiResolved[]): number | null {
  for (const node of nodes) {
    if (node.kind !== 'component' || drawsItself(node)) return node.offset
    const inside = firstVisibleOffset(node.children)
    if (inside !== null) return inside
  }
  return null
}

/**
 * Keeps the nodes of the last pass that cannot have changed, so React skips them while the source grows. Only
 * valid when `next` was read from a longer version of the same source: there, a closed element is final.
 */
export function reuseNodes(previous: readonly UiResolved[], next: UiResolved[]): UiResolved[] {
  return next.map((node, index) => {
    const before = previous[index]
    if (!before || before.kind !== node.kind || before.key !== node.key) return node
    if (node.kind === 'text') return before.kind === 'text' && before.value === node.value ? before : node
    if (before.kind === 'text') return node
    if (before.closed) return before
    return { ...node, children: reuseNodes(before.children, node.children) }
  })
}
