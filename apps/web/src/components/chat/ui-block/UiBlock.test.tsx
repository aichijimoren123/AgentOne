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

describe('UiBlock: data components', () => {
  const chart = (props: string) => render(<UiBlock source={`<Chart ${props} />`} />)
  const points = () => document.querySelectorAll('svg [data-point]')

  test('a line chart steps through its points with the arrow keys and says each one', () => {
    chart(
      'type="line" title="Build" unit="s" data={[{ x: "v1", web: 52, api: 9 }, { x: "v2", web: 47 }, { x: "v3", web: 41, api: 8 }]}',
    )
    expect(points()).toHaveLength(5)
    const slider = screen.getByRole('slider', { name: 'Build' })
    expect(slider.getAttribute('aria-valuetext')).toBe('v3: web 41s, api 8s')
    fireEvent.keyDown(slider, { key: 'ArrowLeft' })
    expect(slider.getAttribute('aria-valuenow')).toBe('2')
    expect(slider.getAttribute('aria-valuetext')).toBe('v2: web 47s, api –')
    fireEvent.keyDown(slider, { key: 'Home' })
    expect(slider.getAttribute('aria-valuetext')).toBe('v1: web 52s, api 9s')
  })

  test('bars with short labels stand up with their values written', () => {
    chart('unit="s" data={[{ x: "web", t: 11 }, { x: "api", t: 85 }]}')
    expect(points()).toHaveLength(2)
    expect(document.querySelector('svg')?.textContent).toContain('85s')
  })

  test('bars with long labels lie on their side, each label with its value', () => {
    chart('unit="KB" data={[{ x: "apps/web/src/index.css", size: 12 }, { x: "apps/web/src/main.tsx", size: 3 }]}')
    expect(screen.queryByRole('slider')).toBeNull()
    expect(screen.getAllByRole('listitem').map((row) => row.textContent)).toEqual([
      'apps/web/src/index.css12 KB',
      'apps/web/src/main.tsx3 KB',
    ])
  })

  test('a chart with no numbers says so instead of drawing an empty frame', () => {
    chart('data={[{ x: "a", state: "ok" }]}')
    expect(block()?.textContent).toBe('No numbers to chart')
  })

  test('progress writes a share or a count, and never runs past the end', () => {
    render(<UiBlock source={'<Progress label="Moved" value={34} max={50} /><Progress label="CPU" value={140} />'} />)
    const [moved, cpu] = screen.getAllByRole('progressbar')
    expect(moved?.getAttribute('aria-valuetext')).toBe('34 / 50')
    expect((moved!.firstElementChild as HTMLElement).style.width).toBe('68%')
    expect(cpu?.getAttribute('aria-valuetext')).toBe('140%')
    expect((cpu!.firstElementChild as HTMLElement).style.width).toBe('100%')
  })

  test('steps say their state, not only by color', () => {
    render(
      <UiBlock
        source={
          '<Steps items={[{ title: "Parse `a`", status: "done" }, { title: "Draw", status: "failed", note: "2 of 5" }, { title: "Ship" }]} />'
        }
      />,
    )
    const rows = screen.getAllByRole('listitem')
    expect(rows.map((row) => row.querySelector('[role="img"]')?.getAttribute('aria-label'))).toEqual([
      'Done',
      'Failed',
      'To do',
    ])
    expect(rows.map((row) => row.textContent)).toEqual(['Parse a', 'Draw2 of 5', 'Ship'])
  })

  test('compare marks the suggested option', () => {
    render(
      <UiBlock
        source={
          '<Compare><Option title="SQLite" recommended><Text>One file.</Text></Option><Option title="Postgres" /></Compare>'
        }
      />,
    )
    expect(ui('Option')).toHaveLength(2)
    const mark = screen.getByRole('img', { name: 'Recommended' })
    expect(mark.closest('[data-ui="Option"]')?.textContent).toBe('SQLiteOne file.')
  })
})

describe('UiBlock: tabs', () => {
  const source =
    '<Tabs><Tab label="Web"><Text>401</Text></Tab><Tab label="Server"><Text>475</Text></Tab><Tab label="All"><Text>876</Text></Tab></Tabs>'
  const tab = (name: string) => screen.getByRole('tab', { name })
  const shown = () => screen.getByRole('tabpanel').textContent

  test('show the first, switch by click and by arrow keys', () => {
    render(<UiBlock source={source} />)
    expect(shown()).toBe('401')
    fireEvent.click(tab('Server'))
    expect(shown()).toBe('475')
    expect(tab('Server').getAttribute('aria-selected')).toBe('true')
    fireEvent.keyDown(tab('Server'), { key: 'ArrowRight' })
    expect(shown()).toBe('876')
    fireEvent.keyDown(tab('All'), { key: 'ArrowRight' })
    expect(shown()).toBe('401')
  })

  test('the choice holds while later tabs stream in', () => {
    const { rerender } = render(<UiBlock source={source.slice(0, source.indexOf('<Tab label="All"'))} />)
    fireEvent.click(tab('Server'))
    const panel = screen.getByRole('tabpanel')
    for (let end = source.indexOf('<Tab label="All"'); end <= source.length; end += 1) {
      rerender(<UiBlock source={source.slice(0, end)} />)
      expect(screen.getByRole('tabpanel')).toBe(panel)
      expect(shown()).toBe('475')
    }
    expect(screen.getAllByRole('tab')).toHaveLength(3)
  })
})
