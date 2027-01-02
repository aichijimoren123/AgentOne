import { afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import type { ApprovalMode, McpServer } from '@/types'
import { ContextSheet, type ContextSkill } from './ContextSheet'
import { ModelSheet } from './ModelPicker'

/**
 * The phone composer's "+" (DESIGN.md → Phone → Chat): one Add list with Photos, Skills and MCP
 * Servers. Skills and MCP Servers each open a page of their own in the same
 * sheet, with Back and Done. No modes, no command search: commands are still a "/" away.
 */

const skills: ContextSkill[] = [
  { name: 'review', description: 'Review the diff', scope: 'project' },
  { name: 'pdf', description: 'Read PDFs', scope: 'user' },
]

function server(name: string, overrides: Partial<McpServer> = {}): McpServer {
  return {
    name,
    scope: 'user',
    source: '~/.pi/agent/mcp.json',
    enabled: true,
    exposure: 'direct',
    transport: 'http',
    command: null,
    url: 'https://example.com/mcp',
    description: null,
    state: 'connected',
    error: null,
    tools: [],
    resources: false,
    authProvider: null,
    oauth: false,
    signedIn: false,
    envKeys: [],
    headerKeys: [],
    config: {},
    ...overrides,
  }
}

const servers = [
  server('github', { state: 'needs-auth', oauth: true }),
  server('figma'),
  server('chrome-devtools', { transport: 'stdio', state: 'connecting' }),
  server('tapd', { scope: 'project', enabled: false, state: 'disabled' }),
]

function open(overrides: Partial<Parameters<typeof ContextSheet>[0]> = {}) {
  const props = {
    open: true,
    onOpenChange: mock<(open: boolean) => void>(() => {}),
    attachDisabledReason: null as string | null,
    onAttach: mock(() => {}),
    skills,
    skillsLoading: false,
    onChooseSkill: mock<(name: string) => void>(() => {}),
    loadMcpServers: mock(async () => servers),
    setMcpServerEnabled: mock(async (_server: McpServer, enabled: boolean) =>
      servers.map((item) => (item.name === 'figma' ? { ...item, enabled } : item)),
    ),
    onConnectMcp: mock<(server: McpServer) => void>(() => {}),
    onBrowseApps: mock(() => {}),
    ...overrides,
  }
  const view = render(<ContextSheet {...props} />)
  return { ...view, props }
}

/** Permissions moved from Add to the model sheet. Exercise the same choices where they now live. */
function openModelSheet(approvalMode: ApprovalMode = 'ask', initialPage: 'models' | 'permissions' = 'models') {
  history.pushState(null, '', 'http://localhost:3000/')
  const onApprovalModeChange = mock<(mode: ApprovalMode) => void>(() => {})
  render(
    <ModelSheet
      models={[]}
      value={null}
      onChange={() => {}}
      open
      onOpenChange={() => {}}
      approvalMode={approvalMode}
      onApprovalModeChange={onApprovalModeChange}
      initialPage={initialPage}
    />,
  )
  return { onApprovalModeChange }
}

/** The browser's Back to an entry: the state below, then popstate (happy-dom's history.back() does neither). */
function systemBackTo(state: Record<string, unknown> | null) {
  act(() => {
    history.replaceState(state, '', location.href)
    window.dispatchEvent(new PopStateEvent('popstate', { state }))
  })
}

/** Lets the sheet's server list arrive. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

function rowsOf(list: HTMLElement) {
  return within(list).getAllByRole('listitem')
}

afterEach(cleanup)

describe('the Context sheet', () => {
  test('is one Add list: Photos, Skills, MCP Servers, and no modes or search', async () => {
    open()
    await settle()
    expect(screen.getByText('Context')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Close' })).toBeTruthy()
    const add = screen.getByRole('list', { name: 'Add' })
    expect(rowsOf(add).map((row) => row.querySelector('[data-slot="row-label"]')?.textContent)).toEqual([
      'Photos',
      'Skills',
      'MCP Servers',
    ])
    expect(screen.queryByRole('button', { name: /^Permissions/ })).toBeNull()
    expect(screen.queryByText('Mode')).toBeNull()
    expect(screen.queryByRole('searchbox')).toBeNull()
  })

  test('each row has a line under it except the last, and presses with the ink wash', async () => {
    open()
    await settle()
    const rows = rowsOf(screen.getByRole('list', { name: 'Add' }))
    for (const row of rows) {
      const button = row.querySelector('button') as HTMLElement
      expect(button.className).toContain('active:bg-foreground/12')
      expect(row.querySelector('[data-slot="row-line"]')?.className).toContain('group-last:border-b-0')
    }
  })

  test('the rows say what is behind them: how many skills and servers, and the permission in effect', async () => {
    const context = open()
    await settle()
    expect(screen.getByRole('button', { name: /^Skills/ }).textContent).toContain('2')
    expect(screen.getByRole('button', { name: /^MCP Servers/ }).textContent).toContain('4')
    context.unmount()
    openModelSheet('full')
    const permissions = screen.getByRole('button', { name: /^Permissions/ })
    expect(permissions.textContent).toContain('Full access')
  })

  test('Photos attaches images and closes the sheet', () => {
    const { props } = open()
    fireEvent.click(screen.getByRole('button', { name: /^Photos/ }))
    expect(props.onAttach).toHaveBeenCalledTimes(1)
    expect(props.onOpenChange).toHaveBeenCalledWith(false)
  })

  test('Photos says why it cannot attach when the model reads no images', () => {
    open({ attachDisabledReason: 'Model One cannot read images' })
    const photos = screen.getByRole('button', { name: /^Photos/ }) as HTMLButtonElement
    expect(photos.disabled).toBe(true)
    expect(photos.textContent).toContain('Model One cannot read images')
  })

  test('with a files picker, Files follows Photos and opens it', async () => {
    const onAttachFiles = mock(() => {})
    const { props } = open({ onAttachFiles })
    await settle()
    const add = screen.getByRole('list', { name: 'Add' })
    expect(rowsOf(add).map((row) => row.querySelector('[data-slot="row-label"]')?.textContent)).toEqual([
      'Photos',
      'Files',
      'Skills',
      'MCP Servers',
    ])
    fireEvent.click(screen.getByRole('button', { name: /^Files/ }))
    expect(onAttachFiles).toHaveBeenCalledTimes(1)
    expect(props.onOpenChange).toHaveBeenCalledWith(false)
  })

  test('Files says why no more can be attached', () => {
    open({ onAttachFiles: () => {}, filesDisabledReason: 'Attach at most 8 files' })
    const files = screen.getByRole('button', { name: /^Files/ }) as HTMLButtonElement
    expect(files.disabled).toBe(true)
    expect(files.textContent).toContain('Attach at most 8 files')
  })
})

describe('the Skills page', () => {
  test('opens in the sheet with Back and Done, and lists every skill', () => {
    const { props } = open()
    fireEvent.click(screen.getByRole('button', { name: /^Skills/ }))
    expect(screen.getByText('Skills', { selector: 'h2' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Back' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /review/ })).toBeTruthy()
    expect(screen.getByRole('button', { name: /pdf/ })).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('Context')).toBeTruthy()

    fireEvent.click(screen.getByRole('button', { name: /^Skills/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(props.onOpenChange).toHaveBeenCalledWith(false)
  })

  test('a skill goes into the message and the sheet closes', () => {
    const { props } = open()
    fireEvent.click(screen.getByRole('button', { name: /^Skills/ }))
    fireEvent.click(screen.getByRole('button', { name: /review/ }))
    expect(props.onChooseSkill).toHaveBeenCalledWith('review')
    expect(props.onOpenChange).toHaveBeenCalledWith(false)
  })

  test('the project’s skills and your own are separate groups', () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: /^Skills/ }))
    expect(within(screen.getByRole('list', { name: 'Project' })).getByText('review')).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Personal' })).getByText('pdf')).toBeTruthy()
  })
})

describe('the MCP Servers page', () => {
  test('puts a server that needs signing in first, then yours, then the project’s', async () => {
    open()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^MCP Servers/ }))
    expect(within(screen.getByRole('list', { name: 'Needs Attention' })).getByText('github')).toBeTruthy()
    const personal = screen.getByRole('list', { name: 'Personal' })
    expect(within(personal).getByText('figma')).toBeTruthy()
    expect(within(personal).getByText('chrome-devtools')).toBeTruthy()
    expect(within(screen.getByRole('list', { name: 'Project' })).getByText('tapd')).toBeTruthy()
  })

  test('a connected server shows a green dot; one that needs signing in offers Connect', async () => {
    const { props } = open()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^MCP Servers/ }))
    const figma = screen.getByText('figma').closest('li') as HTMLElement
    expect(figma.querySelector('[data-state="connected"]')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Connect github' }))
    expect(props.onConnectMcp).toHaveBeenCalledWith(servers[0])
  })

  test('the switch turns a server on or off', async () => {
    const { props } = open()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^MCP Servers/ }))
    fireEvent.click(screen.getByRole('switch', { name: 'Turn off figma' }))
    await settle()
    expect(props.setMcpServerEnabled).toHaveBeenCalledWith(servers[1], false)
    expect((screen.getByRole('switch', { name: 'Turn on figma' }) as HTMLElement).getAttribute('aria-checked')).toBe(
      'false',
    )
  })
})

describe('Apps inside the sheet', () => {
  const realFetch = globalThis.fetch
  // Apps loads its list from the host; held pending, the pages show their loading state.
  beforeEach(() => {
    globalThis.fetch = mock(() => new Promise<Response>(() => {})) as unknown as typeof fetch
  })
  afterEach(() => {
    globalThis.fetch = realFetch
  })

  test('Connect Apps… opens Apps in the same sheet, and Back returns to MCP Servers', async () => {
    const { props } = open()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^MCP Servers/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Connect Apps/ }))
    expect(screen.getByText('Apps', { selector: 'h2' })).toBeTruthy()
    expect(screen.getByRole('searchbox', { name: 'Search apps' })).toBeTruthy()
    expect(props.onOpenChange).not.toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Back' }))
    expect(screen.getByText('MCP Servers', { selector: 'h2' })).toBeTruthy()
  })

  test('your own server signs in on its Apps page inside the sheet', async () => {
    const { props } = open({
      appsPageFor: (item: McpServer) => (item.scope === 'user' ? `sign-in/${item.name}` : null),
    })
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^MCP Servers/ }))
    fireEvent.click(screen.getByRole('button', { name: 'Connect github' }))
    expect(screen.getByText('Sign In to github', { selector: 'h2' })).toBeTruthy()
    expect(props.onConnectMcp).not.toHaveBeenCalled()
    expect(props.onOpenChange).not.toHaveBeenCalled()
  })

  test('with no servers yet, Connect Apps… is still there', async () => {
    open({ loadMcpServers: mock(async () => []) })
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^MCP Servers/ }))
    expect(screen.getByText('No MCP servers yet.')).toBeTruthy()
    expect(screen.getByRole('button', { name: /^Connect Apps/ })).toBeTruthy()
  })

  test('the system Back walks back a page at a time, then closes the sheet', async () => {
    // A sheet that unmounted open in an earlier test leaves its entry behind.
    history.replaceState(null, '', location.href)
    const { props } = open()
    await settle()
    fireEvent.click(screen.getByRole('button', { name: /^MCP Servers/ }))
    fireEvent.click(screen.getByRole('button', { name: /^Connect Apps/ }))
    expect(history.state).toEqual({ contextSheet: 3 })
    systemBackTo({ contextSheet: 2 })
    expect(screen.getByText('MCP Servers', { selector: 'h2' })).toBeTruthy()
    systemBackTo({ contextSheet: 1 })
    expect(screen.getByText('Context', { selector: 'h2' })).toBeTruthy()
    systemBackTo(null)
    expect(props.onOpenChange).toHaveBeenCalledWith(false)
  })
})

describe('the Permissions page', () => {
  test('marks the mode in effect, and choosing one sets it and goes back', () => {
    const props = openModelSheet()
    fireEvent.click(screen.getByRole('button', { name: /^Permissions/ }))
    expect(screen.getByText('Permissions', { selector: 'h2' })).toBeTruthy()
    expect(screen.getByRole('button', { name: /Ask for approval/ }).getAttribute('aria-pressed')).toBe('true')
    fireEvent.click(screen.getByRole('button', { name: /Full access/ }))
    expect(props.onApprovalModeChange).toHaveBeenCalledWith('full')
    expect(screen.getByText('Model', { selector: 'h2' })).toBeTruthy()
  })

  test('can open straight to it, for /permissions', () => {
    openModelSheet('ask', 'permissions')
    expect(screen.getByText('Permissions', { selector: 'h2' })).toBeTruthy()
  })
})

describe('a skill row', () => {
  test('is just the name: no icon, no description, a line under it, and the press wash', () => {
    open()
    fireEvent.click(screen.getByRole('button', { name: /^Skills/ }))
    const row = screen.getByRole('button', { name: 'review' })
    expect(row.textContent).toBe('review')
    expect(row.querySelector('svg')).toBeNull()
    expect(screen.queryByText('Review the diff')).toBeNull()
    expect(row.className).toContain('active:bg-foreground/12')
    expect(row.querySelector('[data-slot="row-line"]')?.className).toContain('border-b')
  })
})
