import { afterEach, describe, expect, test } from 'bun:test'
import { panelKey, panelScopeOf, useSidePanel, type PanelTab, type PanelTool } from './side-panel-store'

const STORAGE_KEY = 'agent-desk.side-panel.v1'
const KEY = 'local:project-1'

/**
 * The panel remembers its tabs in localStorage, so a tool that has been taken out of the menu can
 * come back in an old tab. Reading it back drops those tabs instead of showing a dead one.
 */

function tab(tool: PanelTool, id = `tab-${tool}`): PanelTab {
  return { id, tool, history: [{ kind: 'home' }], index: 0 }
}

function storeTabs(tabs: PanelTab[], activeTabId: string | null) {
  window.localStorage.setItem(
    STORAGE_KEY,
    JSON.stringify({
      state: {
        projects: {
          [KEY]: { tabs, activeTabId, expanded: [], recents: [], treeVisible: true },
        },
        width: null,
        treeWidth: null,
      },
      version: 1,
    }),
  )
}

/** A reload: the stored panel replaces what this page held in memory. */
async function reload() {
  await useSidePanel.persist.rehydrate()
  return useSidePanel.getState().projects[KEY]
}

afterEach(async () => {
  window.localStorage.removeItem(STORAGE_KEY)
  await useSidePanel.persist.rehydrate()
})

describe('the side panel’s remembered tabs', () => {
  test('a stored Side Chat tab is dropped, and the tab after it becomes active', async () => {
    storeTabs([tab('files'), tab('side-chat'), tab('changes')], 'tab-side-chat')
    const panel = await reload()
    expect(panel?.tabs.map((item) => item.tool)).toEqual(['files', 'changes'])
    // 和关闭标签一样：落在原来那个位置的右边一格。
    expect(panel?.activeTabId).toBe('tab-changes')
  })

  test('several Side Chat tabs go, and the tabs it kept are untouched', async () => {
    storeTabs([tab('side-chat', 'a'), tab('terminal', 'b'), tab('side-chat', 'c')], 'tab-terminal')
    const panel = await reload()
    expect(panel?.tabs.map((item) => item.id)).toEqual(['b'])
    expect(panel?.activeTabId).toBe('b')
  })

  test('only Side Chat tabs: the panel comes back empty, with no active tab', async () => {
    storeTabs([tab('side-chat')], 'tab-side-chat')
    const panel = await reload()
    expect(panel?.tabs).toEqual([])
    expect(panel?.activeTabId).toBeNull()
  })

  test('Side Chat is still a known tool, for when it comes back', async () => {
    const tool: PanelTool = 'side-chat'
    storeTabs([tab(tool)], tool)
    // Stored, but not offered: the tab goes, and nothing else does.
    storeTabs([tab(tool), tab('files')], tool)
    const panel = await reload()
    expect(panel?.tabs.map((item) => item.tool)).toEqual(['files'])
  })
})

describe('which tabs a chat sees', () => {
  const project = { id: 'p1' }
  const plain = { id: 's1', projectId: 'p1', worktree: null }
  const isolated = (id: string) => ({
    id,
    projectId: 'p1',
    worktree: { branch: `desk/${id}`, baseRef: 'main', baseCommit: 'abc', missing: false },
  })

  test('chats in the project folder share the project’s tabs, under the key they always had', () => {
    expect(panelScopeOf(project, plain)).toEqual({ projectId: 'p1', chatId: null })
    expect(panelScopeOf(project, null)).toEqual({ projectId: 'p1', chatId: null })
    expect(panelKey('host-1', 'p1')).toBe('host-1:p1')
    expect(panelKey(null, 'p1', null)).toBe('local:p1')
  })

  test('each chat with its own worktree has tabs of its own', () => {
    const one = panelScopeOf(project, isolated('s2'))
    const two = panelScopeOf(project, isolated('s3'))
    expect(one).toEqual({ projectId: 'p1', chatId: 's2' })
    expect(panelKey(null, one.projectId, one.chatId)).toBe('local:p1:s2')
    expect(panelKey(null, two.projectId, two.chatId)).not.toBe(panelKey(null, one.projectId, one.chatId))
  })

  test('a chat of another project does not decide this project’s tabs', () => {
    expect(panelScopeOf({ id: 'p2' }, isolated('s2'))).toEqual({ projectId: 'p2', chatId: null })
  })
})
