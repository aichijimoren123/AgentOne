import { describe, expect, test } from 'bun:test'
import { PANEL_TOOLS, type PanelTool } from '@/state/side-panel-store'
import { CHAT_TOOLS, TOOLS } from './tools'

/**
 * The panel's menu and the store's list of offered tools are two places naming the same thing: the
 * menu shows them, the store drops a stored tab that names one it does not offer. A tool added to one
 * and not the other either never shows up or comes back as a dead tab, so they have to match.
 */

describe('the side panel’s tools', () => {
  test('the menu offers exactly the tools the store keeps', () => {
    expect(TOOLS.map((item) => item.id)).toEqual([...PANEL_TOOLS])
  })

  test('every offered tool has a label and an icon', () => {
    for (const tool of TOOLS) {
      expect(tool.label.length).toBeGreaterThan(0)
      expect(tool.icon).toBeTruthy()
    }
  })

  test('Side Chat is offered in a chat, never as a project-wide tool', () => {
    const sideChat: PanelTool = 'side-chat'
    expect(PANEL_TOOLS).not.toContain(sideChat)
    expect(TOOLS.some((item) => item.id === sideChat)).toBe(false)
    expect(CHAT_TOOLS.find((item) => item.id === sideChat)?.label).toBe('Side Chat')
  })
})
