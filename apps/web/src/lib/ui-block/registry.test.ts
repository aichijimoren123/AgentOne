import { describe, expect, test } from 'bun:test'
import { parseUi } from './parse'
import {
  collectIssues,
  componentSpec,
  firstVisibleOffset,
  resolveUi,
  reuseNodes,
  UI_COMPONENTS,
  type UiResolved,
} from './registry'

function resolve(source: string): UiResolved[] {
  const parsed = parseUi(source)
  expect(parsed.error).toBeNull()
  return resolveUi(parsed.nodes)
}

function first(source: string) {
  const [node] = resolve(source)
  if (node?.kind !== 'component') throw new Error(`expected a component, got ${node?.kind}`)
  return node
}

describe('catalog', () => {
  test('names are unique and start with a capital', () => {
    const names = UI_COMPONENTS.map((spec) => spec.name)
    expect(new Set(names).size).toBe(names.length)
    for (const name of names) expect(name).toMatch(/^[A-Z][A-Za-z]+$/)
  })

  test.each(UI_COMPONENTS.map((spec) => [spec.name, spec.example]))(
    'the %s example parses and resolves without issues',
    (name, example) => {
      const nodes = resolve(example)
      expect(collectIssues(nodes)).toEqual([])
      const names: string[] = []
      const walk = (list: UiResolved[]) =>
        list.forEach((node) => {
          if (node.kind !== 'text') {
            names.push(node.name)
            walk(node.children)
          }
        })
      walk(nodes)
      expect(names).toContain(name)
    },
  )

  test('children rules name only components in the catalog', () => {
    for (const spec of UI_COMPONENTS) {
      if (typeof spec.children === 'object') {
        for (const child of spec.children.only) expect(componentSpec(child)).toBeDefined()
      }
      for (const parent of spec.parents ?? []) expect(componentSpec(parent)).toBeDefined()
    }
  })
})

describe('resolveUi: attributes', () => {
  test('fills defaults for attributes not given', () => {
    expect(first('<Row />').props).toEqual({ gap: 'md', wrap: true })
    expect(first('<Progress value={3} />').props).toEqual({ value: 3, max: 100 })
  })

  test('a missing required attribute is an issue', () => {
    const node = first('<Stat label="Time" />')
    expect(node.issues).toEqual(['value: missing'])
    expect(node.props).toEqual({ label: 'Time', tone: 'neutral' })
  })

  test('a wrong enum falls back to its default', () => {
    const node = first('<Stat label="a" value="1" tone="purple" />')
    expect(node.props.tone).toBe('neutral')
    expect(node.issues).toEqual(['tone: expected one of neutral, good, bad, got "purple"; used "neutral"'])
  })

  test('text takes numbers and booleans; numbers take numeric text', () => {
    expect(first('<Stat label={1} value={2.5} />').props).toMatchObject({ label: '1', value: '2.5' })
    expect(first('<Progress value="1,200" max="2000" />').props).toEqual({ value: 1200, max: 2000 })
    expect(first('<Option title="A" recommended="true" />').props.recommended).toBe(true)
  })

  test('numbers out of range are clamped', () => {
    const node = first('<Grid cols={9} />')
    expect(node.props.cols).toBe(4)
    expect(node.issues).toEqual(['cols: 9 is out of range; used 4'])
  })

  test('unknown attributes are dropped', () => {
    const node = first('<Divider className="x" style={{ color: "red" }} />')
    expect(node.props).toEqual({})
    expect(node.issues).toEqual(['className: unknown attribute; ignored', 'style: unknown attribute; ignored'])
  })

  test('lists keep their good items and are cut at their maximum', () => {
    const options = JSON.stringify(['a', 'b', { no: 1 }, 'c', 'd', 'e', 'f', 'g'])
    const node = first(`<Choice options={${options}} />`)
    expect(node.props.options).toEqual(['a', 'b', 'c', 'd', 'e'])
    expect(node.issues).toEqual([
      'options: 8 items, kept the first 6',
      'options[2]: expected text, got an object; dropped',
    ])
  })

  test('objects in a list are checked field by field', () => {
    const node = first('<Steps items={[{ title: "A", status: "done" }, { status: "weird", extra: 1 }]} />')
    expect(node.props.items).toEqual([{ title: 'A', status: 'done' }, { status: 'todo' }])
    expect(node.issues).toEqual([
      'items[1].title: missing',
      'items[1].status: expected one of done, active, todo, failed, skipped, got "weird"; used "todo"',
      'items[1].extra: unknown attribute; ignored',
    ])
  })

  test('chart rows take numbers (numeric text becomes a number) and text under any key', () => {
    const node = first('<Chart data={[{ x: "Mon", a: 1, b: "2" }, { x: "Tue", a: [1] }]} />')
    expect(node.props.data).toEqual([{ x: 'Mon', a: 1, b: 2 }, { x: 'Tue' }])
    expect(node.issues).toEqual(['data[1].a: unexpected a list; dropped'])
  })
})

describe('resolveUi: children', () => {
  test('unknown components are kept as placeholders with their children', () => {
    const [node] = resolve('<Sparkle><Text>inside</Text></Sparkle>')
    expect(node).toMatchObject({ kind: 'unknown', name: 'Sparkle', closed: true })
    expect(node?.kind === 'unknown' && node.children[0]?.kind).toBe('component')
    expect(collectIssues(resolve('<Sparkle />'))).toEqual(['<Sparkle>: unknown component'])
  })

  test('inline components keep text and drop elements', () => {
    const node = first('<Text>hi <Badge>x</Badge> there</Text>')
    expect(node.children.map((child) => child.kind)).toEqual(['text', 'text'])
    expect(node.issues).toEqual(['<Badge> is not allowed inside <Text>; dropped'])
  })

  test('components that hold nothing drop their children', () => {
    expect(first('<Divider>text</Divider>').issues).toEqual(['Text is not allowed inside <Divider>; dropped'])
  })

  test('Tabs hold only Tab', () => {
    const node = first('<Tabs><Tab label="A" /><Text>stray</Text>loose</Tabs>')
    expect(node.children.map((child) => child.kind !== 'text' && child.name)).toEqual(['Tab'])
    expect(node.issues).toEqual([
      '<Text> is not allowed inside <Tabs>; dropped',
      'Text is not allowed inside <Tabs>; dropped',
    ])
  })

  test('Tab outside Tabs is noted but still rendered', () => {
    const node = first('<Tab label="A" />')
    expect(node.issues).toEqual(['belongs inside <Tabs>'])
  })

  test('closed follows the parser while streaming', () => {
    const parsed = parseUi('<Card><Text>so far', { partial: true })
    const [card] = resolveUi(parsed.nodes)
    expect(card?.kind === 'component' && card.closed).toBe(false)
  })

  test('collectIssues prefixes each issue with its component', () => {
    expect(collectIssues(resolve('<Card><Stat label="a" /></Card>'))).toEqual(['<Stat> value: missing'])
  })
})

describe('streaming helpers', () => {
  const partial = (source: string) => resolveUi(parseUi(source, { partial: true }).nodes)

  test('empty containers are not visible; the first thing in them is', () => {
    expect(firstVisibleOffset(partial('<Card><Row gap="sm">'))).toBeNull()
    expect(firstVisibleOffset(partial('{/* note */}'))).toBeNull()
    const source = '<Row><Stat label="A" value="1" /><Divider /></Row>'
    expect(firstVisibleOffset(partial(source))).toBe(source.indexOf('/>') + 2)
  })

  test('a title shows a container by itself, and an unknown name shows its placeholder', () => {
    expect(firstVisibleOffset(partial('<Card title="Build">'))).toBe('<Card title="Build">'.length)
    expect(firstVisibleOffset(partial('<Sparkle>'))).toBe('<Sparkle>'.length)
  })

  test('a component without any of its data is not visible', () => {
    expect(firstVisibleOffset(partial('<Table columns={[]} rows={[]} />'))).toBeNull()
  })

  test('reuseNodes keeps closed nodes and rebuilds open ones', () => {
    const before = partial('<Card><Stat label="A" value="1" /><Text>so')
    const after = reuseNodes(before, partial('<Card><Stat label="A" value="1" /><Text>so far</Text>'))
    const [oldCard, newCard] = [before[0], after[0]]
    if (oldCard?.kind !== 'component' || newCard?.kind !== 'component') throw new Error('expected cards')
    expect(newCard).not.toBe(oldCard)
    expect(newCard.children[0]).toBe(oldCard.children[0]!)
    expect(newCard.children[1]).not.toBe(oldCard.children[1])
    expect(newCard.children[1]).toMatchObject({ closed: true, children: [{ value: 'so far' }] })
  })
})

test('chart rows keep versions and ids as they were written', () => {
  const node = first('<Chart data={[{ x: "1.10", a: "2" }, { x: "007", a: 3 }]} />')
  expect(node.props.data).toEqual([
    { x: '1.10', a: 2 },
    { x: '007', a: 3 },
  ])
})
