import { afterEach, describe, expect, test } from 'bun:test'
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { UI_COMPONENTS } from '@/lib/ui-block/registry'
import { UiBlock } from './UiBlock'

afterEach(cleanup)

const block = () => document.querySelector('[data-slot="ui-block"]')
const code = () => document.querySelector('[data-slot="code-block"]')
const ui = (name: string) => [...document.querySelectorAll<HTMLElement>(`[data-ui="${name}"]`)]

describe('UiBlock', () => {
  test('renders components with their text, and no code card', () => {
    render(
      <UiBlock
        source={`<Row>
  <Stat label="Tests" value="1,284" delta="+12" />
  <Stat label="Time" value="41s" delta="-18%" tone="good" />
</Row>
<Text>Measured on **main** with \`bun test\`.</Text>`}
      />,
    )
    expect(code()).toBeNull()
    expect(ui('Stat').map((stat) => stat.textContent)).toEqual(['Tests1,284+12', 'Time41s-18%'])
    expect(ui('Text')[0]?.querySelector('strong')?.textContent).toBe('main')
    expect(ui('Text')[0]?.querySelector('code')?.textContent).toBe('bun test')
  })

  test('sits in one frame, unless it starts with cards of its own', () => {
    const { rerender } = render(<UiBlock source={'<Row><Card title="A" /><Card title="B" /></Row>'} />)
    const framed = () => block()!.querySelectorAll('.border-border.bg-card').length
    expect(framed()).toBe(1)
    rerender(<UiBlock source={'<Card title="A" /><Card title="B" />'} />)
    expect(framed()).toBe(2)
  })

  test('headings, dividers and callouts say what they are', () => {
    render(
      <UiBlock
        source={'<Heading level={1}>Results</Heading><Divider /><Callout tone="warn" title="Heads up">Flaky.</Callout>'}
      />,
    )
    expect(screen.getByRole('heading', { name: 'Results' }).getAttribute('aria-level')).toBe('3')
    expect(screen.getByRole('separator')).toBeDefined()
    expect(screen.getByRole('note').textContent).toBe('Heads upFlaky.')
    expect(screen.getByRole('img', { name: 'Warning' })).toBeDefined()
  })

  test('a table lines numbers up on the right unless told otherwise', () => {
    render(
      <UiBlock
        source={
          '<Table columns={["File", "Tests", "Time", "Note"]} align={["left", "left"]} rows={[["`a.ts`", 401, "11s", "ok"], ["__init__.py", 12, "-", ""]]} />'
        }
      />,
    )
    const rows = screen.getAllByRole('row').map((row) => [...row.children].map((cell) => cell.textContent))
    expect(rows).toEqual([
      ['File', 'Tests', 'Time', 'Note'],
      ['a.ts', '401', '11s', 'ok'],
      ['__init__.py', '12', '-', ''],
    ])
    const sides = screen
      .getAllByRole('columnheader')
      .map((cell) => /text-(left|right|center)/.exec(cell.className)?.[1])
    expect(sides).toEqual(['left', 'left', 'right', 'left'])
  })

  test('an unknown component keeps its place and its children', () => {
    render(<UiBlock source={'<Sparkle><Text>inside</Text></Sparkle>'} />)
    expect(block()?.textContent).toBe('Unsupported: <Sparkle>inside')
  })

  test('links open outside, and only http(s) ones are links', () => {
    render(<UiBlock source={'<Text>[docs](https://a.dev) [bad](javascript:alert)</Text>'} />)
    const links = screen.getAllByRole('link')
    expect(links).toHaveLength(1)
    expect(links[0]?.getAttribute('rel')).toBe('noreferrer')
    expect(links[0]?.getAttribute('target')).toBe('_blank')
  })

  test('markup in values is text, never elements', () => {
    render(<UiBlock source={'<Stat label="<img src=x onerror=y>" value="<b>1</b>" />'} />)
    expect(block()?.querySelector('img, b')).toBeNull()
    expect(ui('Stat')[0]?.textContent).toBe('<img src=x onerror=y><b>1</b>')
  })
})

describe('UiBlock: what cannot be read', () => {
  test('shows the source as code, with the reason', () => {
    const source = '<Row><Stat label="A" value={total} /></Row>'
    render(<UiBlock source={source} />)
    expect(block()).toBeNull()
    expect(code()?.textContent).toContain(source)
    expect(code()?.textContent).toContain('Couldn’t render: "total" is not a value')
  })

  test('a block with nothing to show is shown as code', () => {
    render(<UiBlock source={'<Row></Row>'} />)
    expect(code()?.textContent).toContain('There is nothing in it to show.')
  })

  test('nothing to show is not a problem while the end is still being revealed', () => {
    const { rerender } = render(<UiBlock source={'<Stat label="A" value={t'} tail />)
    expect(code()).toBeNull()
    rerender(<UiBlock source={'<Stat label="A" value={total} />'} tail />)
    expect(code()?.textContent).toContain('"total" is not a value')
  })

  test('a reply that was cut off keeps the components it got to', () => {
    render(<UiBlock source={'<Card title="Build"><Text>Passed</Text><Stat label="Ti'} />)
    expect(code()).toBeNull()
    expect(block()?.textContent).toBe('BuildPassed')
  })
})

describe('UiBlock: source', () => {
  test('switches to the source with its problems, and back', () => {
    const source = '<Stat label="A" value="1" tone="purple" />'
    render(<UiBlock source={source} />)
    fireEvent.click(screen.getByRole('button', { name: 'Show source' }))
    expect(block()).toBeNull()
    expect(code()?.textContent).toContain(source)
    expect(code()?.textContent).toContain('<Stat> tone: expected one of neutral, good, bad')
    fireEvent.click(screen.getByRole('button', { name: 'Show result' }))
    expect(ui('Stat')).toHaveLength(1)
  })
})

describe('UiBlock: growing source', () => {
  test('elements on screen stay the same DOM nodes at every length', () => {
    const source = `<Card title="Run">
  <Row>
    <Stat label="Tests" value="12" />
    <Badge tone="good">Passing</Badge>
  </Row>
  <Table columns={["a", "b"]} rows={[["x", 1], ["y", 2]]} />
  <Text>Done, see \`log\`.</Text>
</Card>`
    const { rerender } = render(<UiBlock source={source.slice(0, 20)} />)
    const seen = new Map<string, Element>()
    for (let end = 20; end <= source.length; end += 1) {
      rerender(<UiBlock source={source.slice(0, end)} />)
      expect(code()).toBeNull()
      for (const [name, element] of seen) expect(ui(name)[0]).toBe(element as HTMLElement)
      for (const element of document.querySelectorAll('[data-ui]')) {
        const name = element.getAttribute('data-ui')!
        if (!seen.has(name)) seen.set(name, element)
      }
    }
    expect([...seen.keys()].sort()).toEqual(['Badge', 'Card', 'Row', 'Stat', 'Table', 'Text'])
  })
})

describe('UiBlock: catalog', () => {
  test.each(UI_COMPONENTS.map((spec) => [spec.name, spec] as const))(
    '%s is drawn unless it is planned',
    (_name, spec) => {
      render(<UiBlock source={spec.example} />)
      expect(document.body.textContent!.includes('Unsupported')).toBe(spec.planned === true)
    },
  )
})
