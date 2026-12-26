import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { renderSkill, SKILL_FILE } from '../../../../../scripts/ui-skill'
import { parseUi } from './parse'
import { collectIssues, resolveUi, UI_COMPONENTS, type UiResolved } from './registry'

const skill = readFileSync(SKILL_FILE, 'utf8')

test('the skill in the repository is the one the catalog generates (run `bun run ui-skill`)', () => {
  expect(skill).toBe(renderSkill())
})

test('its description fits what pi accepts, and says when to read it', () => {
  const line = /^description: (.*)$/m.exec(skill)![1]!
  const description = JSON.parse(line) as string
  expect(description.length).toBeLessThan(500)
  expect(description).toContain('```ui')
})

test('it lists every component that can be drawn and names none that cannot', () => {
  const listed = [...skill.matchAll(/^### (.+)$/gm)].map((match) => match[1]!)
  expect(listed).toEqual(UI_COMPONENTS.filter((spec) => !spec.planned).map((spec) => spec.name))
  for (const spec of UI_COMPONENTS.filter((item) => item.planned)) {
    expect(skill).not.toMatch(new RegExp(`<${spec.name}\\b`))
  }
})

test('its examples parse, have no problems, and use only listed components', () => {
  const blocks = [...skill.matchAll(/^```ui\n([\s\S]*?)^```$/gm)].map((match) => match[1]!)
  expect(blocks.length).toBeGreaterThanOrEqual(3)
  const planned = new Set(UI_COMPONENTS.filter((spec) => spec.planned).map((spec) => spec.name))
  const names = (nodes: UiResolved[]): string[] =>
    nodes.flatMap((node) => (node.kind === 'text' ? [] : [node.name, ...names(node.children)]))
  for (const block of blocks) {
    const parsed = parseUi(block)
    expect(parsed.error).toBeNull()
    const nodes = resolveUi(parsed.nodes)
    expect(collectIssues(nodes)).toEqual([])
    expect(names(nodes).filter((name) => planned.has(name))).toEqual([])
  }
})
