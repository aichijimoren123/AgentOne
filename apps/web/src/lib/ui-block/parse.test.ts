import { describe, expect, test } from 'bun:test'
import { parseUi, type UiElement, type UiNode } from './parse'

/** A compact view of a tree for assertions: `Name{props}[children]`, text as its value. */
function shape(nodes: UiNode[]): unknown[] {
  return nodes.map((node) =>
    node.type === 'text'
      ? node.value
      : {
          [node.name]: { ...node.props },
          ...(node.children.length ? { children: shape(node.children) } : {}),
        },
  )
}

function only(source: string): UiElement {
  const result = parseUi(source)
  expect(result.error).toBeNull()
  expect(result.nodes).toHaveLength(1)
  return result.nodes[0] as UiElement
}

describe('parseUi: elements and attributes', () => {
  test('reads self-closing and nested elements', () => {
    const result = parseUi('<Row>\n  <Stat label="Pass" value="128" />\n  <Stat label="Fail" value="0" />\n</Row>')
    expect(result.error).toBeNull()
    expect(result.complete).toBe(true)
    expect(shape(result.nodes)).toEqual([
      {
        Row: {},
        children: [{ Stat: { label: 'Pass', value: '128' } }, { Stat: { label: 'Fail', value: '0' } }],
      },
    ])
  })

  test('reads literal values in braces: numbers, booleans, null, lists, objects', () => {
    const el = only(
      `<Chart cols={3} neg={-1.5e2} on={true} off={false} none={null} list={[1, 'two', "three",]} obj={{ x: "Mon", 'y': 2, "z": [true], }} />`,
    )
    expect(el.props).toEqual({
      cols: 3,
      neg: -150,
      on: true,
      off: false,
      none: null,
      list: [1, 'two', 'three'],
      obj: { x: 'Mon', y: 2, z: [true] },
    })
  })

  test('a bare attribute is true', () => {
    expect(only('<Option title="A" recommended />').props).toEqual({ title: 'A', recommended: true })
  })

  test('single-quoted attribute strings and entities in them', () => {
    expect(only(`<Text a='it is' b="a &amp; b" />`).props).toEqual({ a: 'it is', b: 'a & b' })
  })

  test('backslashes are literal in attribute strings but escape inside braces', () => {
    expect(only('<T a="C:\\dir" b={"line\\nnext \\u00e9 \\x41"} />').props).toEqual({
      a: 'C:\\dir',
      b: 'line\nnext é A',
    })
  })

  test('backtick strings without ${} are allowed', () => {
    expect(only('<T a={`multi\nline`} />').props).toEqual({ a: 'multi\nline' })
  })

  test('comments inside tags, braces, and among children are skipped', () => {
    const result = parseUi('<Row /* a */ gap="sm" // b\n>{/* hidden */}<Stat value={/* c */ 1} /></Row>')
    expect(result.error).toBeNull()
    expect(shape(result.nodes)).toEqual([{ Row: { gap: 'sm' }, children: [{ Stat: { value: 1 } }] }])
  })

  test('fragments add their children to the parent with distinct keys', () => {
    const result = parseUi('<Stat /><><Stat /><Badge>x</Badge></>')
    expect(result.error).toBeNull()
    expect(result.nodes.map((node) => node.key)).toEqual(['Stat#0', 'Stat#1', 'Badge#0'])
  })

  test('__proto__ keys are dropped', () => {
    const el = only('<T a={{ "__proto__": { "polluted": true }, ok: 1 }} />')
    expect(el.props.a).toEqual({ ok: 1 })
    expect(({} as Record<string, unknown>).polluted).toBeUndefined()
  })
})

describe('parseUi: text children', () => {
  test('follows JSX whitespace: trims lines, joins with a space, drops blank text', () => {
    const result = parseUi('<Text>\n  Hello\n  **world**\n</Text>\n\n<Divider />')
    expect(shape(result.nodes)).toEqual([{ Text: {}, children: ['Hello **world**'] }, { Divider: {} }])
  })

  test('keeps text on one line as written, decodes entities', () => {
    expect(shape(parseUi('<Text>a &lt; b &#x41; &#66; &bogus;</Text>').nodes)).toEqual([
      { Text: {}, children: ['a < b A B &bogus;'] },
    ])
  })

  test('string and number literals among children read as text', () => {
    expect(shape(parseUi('<Text>Count: {42} {"<tag>"}</Text>').nodes)).toEqual([
      { Text: {}, children: ['Count: 42 <tag>'] },
    ])
  })

  test('a list as a child is an error', () => {
    expect(parseUi('<Text>{[1, 2]}</Text>').error?.message).toContain('Only text and numbers')
  })

  test('text keys are stable and count separately from elements', () => {
    const result = parseUi('<Card>one<Badge>b</Badge>two</Card>')
    const card = result.nodes[0] as UiElement
    expect(card.children.map((node) => node.key)).toEqual(['#text#0', 'Badge#0', '#text#1'])
  })
})

describe('parseUi: rejects what is not a literal', () => {
  test.each([
    ['an identifier', '<T a={value} />', '"value" is not a value'],
    ['a call', '<T a={fn()} />', '"fn" is not a value'],
    ['an expression', '<T a={1 + 2} />', 'Expected "}"'],
    ['a spread', '<T {...props} />', 'Spread attributes'],
    ['a template hole', '<T a={`x ${y}`} />', 'Template strings'],
    ['an unquoted attribute', '<T a=b />', 'Expected a quoted value'],
  ])('%s', (_label, source, message) => {
    const result = parseUi(source)
    expect(result.error?.message).toContain(message)
    expect(result.complete).toBe(false)
  })

  test('a mismatched closing tag is an error, with what was read before it', () => {
    const result = parseUi('<Card><Text>hi</Card>')
    expect(result.error?.message).toBe('Expected </Text> but found </Card>.')
    expect(shape(result.nodes)).toEqual([{ Card: {}, children: [{ Text: {}, children: ['hi'] }] }])
  })

  test('a closing tag with nothing open is an error', () => {
    expect(parseUi('<Divider /></Card>').error?.message).toBe('Found </Card> with nothing open.')
  })
})

describe('parseUi: unfinished source', () => {
  test('without partial, an unclosed element is an error but its tree is kept', () => {
    const result = parseUi('<Card><Text>hi')
    expect(result.complete).toBe(false)
    expect(result.error?.message).toContain('ended before')
    expect(shape(result.nodes)).toEqual([{ Card: {}, children: [{ Text: {}, children: ['hi'] }] }])
  })

  test('with partial, open elements close for it and are marked open', () => {
    const result = parseUi('<Card title="Build"><Text>Passed in', { partial: true })
    expect(result.error).toBeNull()
    expect(result.complete).toBe(false)
    const card = result.nodes[0] as UiElement
    const text = card.children[0] as UiElement
    expect(card.closed).toBe(false)
    expect(text.closed).toBe(false)
    expect(shape(result.nodes)).toEqual([
      { Card: { title: 'Build' }, children: [{ Text: {}, children: ['Passed in'] }] },
    ])
  })

  test('a start tag still being written is left out', () => {
    for (const tail of [
      '<',
      '<St',
      '<Stat',
      '<Stat label',
      '<Stat label=',
      '<Stat label="Pa',
      '<Stat label="Pass" /',
    ]) {
      const result = parseUi(`<Row><Badge>ok</Badge>${tail}`, { partial: true })
      expect(result.error).toBeNull()
      expect(shape(result.nodes)).toEqual([{ Row: {}, children: [{ Badge: {}, children: ['ok'] }] }])
    }
  })

  test('a value in braces still being written is left out with its element', () => {
    for (const tail of ['{', '{[1, ', '{[{ x: "Mo', '{{ a: tru', '{-', '{1']) {
      const result = parseUi(`<Divider /><Chart data=${tail}`, { partial: true })
      expect(result.error).toBeNull()
      expect(shape(result.nodes)).toEqual([{ Divider: {} }])
    }
  })

  test('text before a child literal still being written stays', () => {
    const result = parseUi('<Text>Hello {"wor', { partial: true })
    expect(shape(result.nodes)).toEqual([{ Text: {}, children: ['Hello '] }])
  })

  test('a closing tag still being written leaves the element open', () => {
    const result = parseUi('<Text>done</Te', { partial: true })
    expect(result.error).toBeNull()
    expect((result.nodes[0] as UiElement).closed).toBe(false)
    expect(shape(result.nodes)).toEqual([{ Text: {}, children: ['done'] }])
  })

  test('an unfinished block comment is unfinished, not an error', () => {
    expect(parseUi('<Divider /> {/* still', { partial: true }).error).toBeNull()
  })

  test('every prefix of a full block parses without throwing, and keys never change', () => {
    const source = [
      '<Card title="Run">',
      '  <Row>',
      '    <Stat label="Tests" value="1,284" delta="+12" />',
      '    <Stat label="Time" value="41s" delta="-18%" tone="good" />',
      '  </Row>',
      '  <Chart type="line" data={[{ x: "v1", t: 52 }, { x: "v2", t: 47 }]} />',
      '  <Text>Done &amp; **dusted** {"!"}</Text>',
      '  <Choice options={["Merge", "Lint first"]} />',
      '</Card>',
    ].join('\n')
    const final = parseUi(source)
    expect(final.error).toBeNull()
    expect(final.complete).toBe(true)

    const keyPaths = (nodes: UiNode[], prefix = ''): string[] =>
      nodes.flatMap((node) => [
        `${prefix}/${node.key}`,
        ...(node.type === 'element' ? keyPaths(node.children, `${prefix}/${node.key}`) : []),
      ])
    const finalKeys = new Set(keyPaths(final.nodes))

    let previousCount = 0
    for (let end = 0; end <= source.length; end += 1) {
      const result = parseUi(source.slice(0, end), { partial: true })
      expect(result.error).toBeNull()
      const keys = keyPaths(result.nodes)
      // Every key seen while streaming is one the finished block has, at the same path.
      for (const key of keys) {
        if (!key.includes('#text')) expect(finalKeys.has(key)).toBe(true)
      }
      // Elements only arrive; none disappears as more source comes in.
      const elements = keys.filter((key) => !key.includes('#text')).length
      expect(elements).toBeGreaterThanOrEqual(previousCount)
      previousCount = elements
    }
  })
})

describe('parseUi: limits', () => {
  test('source over the length limit is refused', () => {
    const result = parseUi('<Divider />'.repeat(10), { limits: { maxSource: 50 } })
    expect(result.error?.limit).toBe(true)
    expect(result.nodes).toEqual([])
  })

  test('too many nodes', () => {
    const result = parseUi('<Divider />'.repeat(5), { limits: { maxNodes: 4 } })
    expect(result.error).toMatchObject({ limit: true, message: 'More than 4 nodes.' })
    expect(result.nodes).toEqual([])
  })

  test('nesting too deep', () => {
    const result = parseUi('<A><A><A><A></A></A></A></A>', { limits: { maxDepth: 3 } })
    expect(result.error?.limit).toBe(true)
  })

  test('a list that is too long', () => {
    const result = parseUi(`<T a={[${'1,'.repeat(6)}]} />`, { limits: { maxArray: 5 } })
    expect(result.error?.limit).toBe(true)
  })

  test('limits also apply while streaming', () => {
    const result = parseUi('<Divider />'.repeat(5) + '<Te', { partial: true, limits: { maxNodes: 4 } })
    expect(result.error?.limit).toBe(true)
  })
})

describe('parseUi: prose in text', () => {
  test('a < that does not start a tag is text', () => {
    expect(shape(parseUi('<Text>a < b and 3 <5</Text>').nodes)).toEqual([{ Text: {}, children: ['a < b and 3 <5'] }])
  })

  test('code spans are taken as written, tags and braces included', () => {
    const result = parseUi('<Text>Use `<Row>` with `{ a: 1 }` or ``a ` b``</Text><Divider />')
    expect(result.error).toBeNull()
    expect(shape(result.nodes)).toEqual([
      { Text: {}, children: ['Use `<Row>` with `{ a: 1 }` or ``a ` b``'] },
      { Divider: {} },
    ])
  })

  test('a stray backtick does not swallow what follows', () => {
    const result = parseUi('<Text>a ` b</Text><Text>c ` d</Text>')
    expect(shape(result.nodes)).toEqual([
      { Text: {}, children: ['a ` b'] },
      { Text: {}, children: ['c ` d'] },
    ])
  })

  test('HTML comments are skipped', () => {
    expect(shape(parseUi('<!-- note <b> --><Divider />').nodes)).toEqual([{ Divider: {} }])
    for (const tail of ['<!', '<!-', '<!-- st']) {
      const result = parseUi(`<Divider />${tail}`, { partial: true })
      expect(result.error).toBeNull()
      expect(shape(result.nodes)).toEqual([{ Divider: {} }])
    }
  })

  test('while streaming, an unfinished code span or entity waits', () => {
    expect(shape(parseUi('<Text>run `<Ro', { partial: true }).nodes)).toEqual([{ Text: {}, children: ['run '] }])
    expect(shape(parseUi('<Text>a &am', { partial: true }).nodes)).toEqual([{ Text: {}, children: ['a '] }])
    expect(shape(parseUi('R&D').nodes)).toEqual(['R&D'])
  })
})

describe('parseUi: streaming guarantees', () => {
  test('an error, once reported, is reported for every longer version', () => {
    for (const source of [
      '<Row><Stat value={fn()} /></Row><Divider />',
      '<Card><Text>hi</Card><Divider />',
      '<T a=b /><Divider />',
      '<T a={`x ${y}`} /> `code` <Divider />',
    ]) {
      let failed = false
      for (let end = 0; end <= source.length; end += 1) {
        const error = parseUi(source.slice(0, end), { partial: true }).error
        if (failed) expect(error).not.toBeNull()
        failed ||= error !== null
      }
      expect(failed).toBe(true)
    }
  })

  test('offsets say where each node first showed', () => {
    const source = '<Card title="A">\n  <Text>hi</Text>\n</Card>'
    const card = parseUi(source).nodes[0] as UiElement
    const text = card.children[0] as UiElement
    expect(card.offset).toBe(source.indexOf('>') + 1)
    expect(text.offset).toBe(source.indexOf('<Text>') + 6)
    expect(text.children[0]!.offset).toBe(source.indexOf('hi') + 1)
  })
})

test('parseUi: keys may be in any script, and stay unfinished while they stream', () => {
  const source = '<Chart data={[{ x: "周一", 请求量: 12, größe: 3, $n: 1 }]} />'
  expect(only(source).props).toEqual({ data: [{ x: '周一', 请求量: 12, größe: 3, $n: 1 }] })
  for (let end = 1; end < source.length; end += 1) {
    expect(parseUi(source.slice(0, end), { partial: true })).toMatchObject({ error: null, nodes: [] })
  }
  expect(parseUi('<T a={变量} />').error?.message).toContain('"变量" is not a value')
})

test('parseUi: a stray closing tag that names no component is skipped at the top level only', () => {
  const result = parseUi('<Divider />\n</parameter>\n<Badge>ok</Badge></div>')
  expect(result.error).toBeNull()
  expect(shape(result.nodes)).toEqual([{ Divider: {} }, { Badge: {}, children: ['ok'] }])
  expect(parseUi('<Card><Text>hi</parameter></Card>').error?.message).toBe('Expected </Text> but found </parameter>.')
})
