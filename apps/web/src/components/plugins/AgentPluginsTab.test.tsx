import { afterEach, beforeEach, expect, mock, test } from 'bun:test'
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { TooltipProvider } from '@/components/ui/tooltip'
import { ChatContext, type ChatContextValue } from '@/state/chat-context'
import { EventsContext, type EventsContextValue } from '@/state/events-context'
import type { AgentPluginDetail, AgentPluginPreview, AgentPluginSummary, Message } from '@/types'
import { UserMessage } from '@/components/chat/UserMessage'
import { AgentPluginsTab } from './AgentPluginsTab'

const samplePlugins: AgentPluginSummary[] = [
  {
    name: 'zeta-tools',
    displayName: 'Zeta Tools',
    version: '1.2.0',
    description: 'Zeta helper plugin',
    enabled: true,
    ok: true,
    pendingApproval: false,
    hasIcon: false,
    counts: { skills: 2, mcpServers: 1, hooks: 0 },
    diagnosticCount: 0,
    failureCount: 0,
    source: { kind: 'local', path: '/tmp/zeta' },
    installedAt: 1000,
  },
  {
    name: 'alpha-guard',
    displayName: 'Alpha Guard',
    version: '0.5.0',
    description: 'Security guardrails',
    enabled: true,
    ok: true,
    pendingApproval: true,
    hasIcon: false,
    counts: { skills: 0, mcpServers: 0, hooks: 2 },
    diagnosticCount: 1,
    failureCount: 1,
    source: { kind: 'git', url: 'https://example.com/alpha.git', commit: 'abc123' },
    installedAt: 2000,
  },
]

const alphaDetail: AgentPluginDetail = {
  ...samplePlugins[1]!,
  author: { name: 'Security Team' },
  homepage: 'https://example.com',
  repository: 'https://example.com/alpha',
  license: 'MIT',
  privacyPolicyUrl: 'https://example.com/privacy',
  termsOfServiceUrl: null,
  skills: [],
  mcpServers: [],
  hooks: [{ event: 'PreToolUse', command: './hooks/guard.sh', args: [], failClosed: true }],
  diagnostics: [{ level: 'warning', scope: 'plugin', message: 'Unknown field ignored' }],
  recentFailures: [{ event: 'PreToolUse', reason: 'timeout', detail: 'Timed out', at: 1500, ms: 10000 }],
}

const previewResult: AgentPluginPreview = {
  previewId: 'prev-1',
  ok: true,
  alreadyInstalled: false,
  requiresStrictAdmin: true,
  plugin: {
    ...alphaDetail,
    name: 'new-guard',
    displayName: 'New Guard',
    pendingApproval: false,
    diagnostics: [],
    recentFailures: [],
    counts: { skills: 1, mcpServers: 0, hooks: 1 },
    skills: [{ name: 'audit', description: 'Run audit', enabled: true }],
  },
}

const eventsValue = {
  subscribe: () => () => {},
} as unknown as EventsContextValue

const realFetch = globalThis.fetch

beforeEach(() => {
  globalThis.fetch = mock(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString()
    if (url.endsWith('/api/plugins/agent') && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify({ plugins: samplePlugins, registryError: null }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.endsWith('/api/plugins/agent/alpha-guard') && (!init?.method || init.method === 'GET')) {
      return new Response(JSON.stringify({ plugin: alphaDetail }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.endsWith('/api/plugins/agent/alpha-guard/approve') && init?.method === 'POST') {
      return new Response(JSON.stringify({ plugin: { ...alphaDetail, pendingApproval: false } }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.endsWith('/api/plugins/agent/preview') && init?.method === 'POST') {
      return new Response(JSON.stringify(previewResult), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.endsWith('/api/plugins/agent/install') && init?.method === 'POST') {
      return new Response(JSON.stringify({ plugin: previewResult.plugin }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url.includes('/api/plugins/agent/zeta-tools') && init?.method === 'PATCH') {
      return new Response(
        JSON.stringify({
          plugin: {
            ...samplePlugins[0],
            enabled: false,
            author: null,
            homepage: null,
            repository: null,
            license: null,
            privacyPolicyUrl: null,
            termsOfServiceUrl: null,
            skills: [],
            mcpServers: [],
            hooks: [],
            diagnostics: [],
            recentFailures: [],
          },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      )
    }
    return new Response(JSON.stringify({ error: `unmocked ${url}` }), { status: 404 })
  }) as unknown as typeof fetch
})

afterEach(() => {
  cleanup()
  globalThis.fetch = realFetch
})

function renderTab() {
  return render(
    <TooltipProvider>
      <EventsContext.Provider value={eventsValue}>
        <AgentPluginsTab query="" />
      </EventsContext.Provider>
    </TooltipProvider>,
  )
}

test('renders plugin list with pending-approval plugins sorted first and toggles enabled switch', async () => {
  renderTab()

  await waitFor(() => {
    expect(screen.getByText('Alpha Guard')).toBeTruthy()
    expect(screen.getByText('Zeta Tools')).toBeTruthy()
  })

  // Pending-approval plugin ("Alpha Guard") is listed before "Zeta Tools"
  const items = screen.getAllByRole('listitem')
  expect(items[0]?.textContent).toContain('Alpha Guard')
  expect(items[0]?.textContent).toContain('Needs approval')
  expect(items[0]?.textContent).toContain('1 failed')
  expect(items[1]?.textContent).toContain('Zeta Tools')

  // Pending-approval switch is disabled; enabled plugin switch invokes PATCH
  const alphaSwitch = screen.getByRole('switch', { name: /Alpha Guard/i })
  expect(alphaSwitch.getAttribute('aria-disabled')).toBe('true')

  const zetaSwitch = screen.getByRole('switch', { name: /Zeta Tools/i })
  fireEvent.click(zetaSwitch)

  await waitFor(() => {
    const calls = (globalThis.fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls
    const patchCall = calls.find(
      ([url, init]) => url.includes('/api/plugins/agent/zeta-tools') && init?.method === 'PATCH',
    )
    expect(patchCall).toBeTruthy()
    expect(JSON.parse(String(patchCall?.[1]?.body))).toEqual({ enabled: false })
  })
})

test('opens plugin detail for pending-approval plugin and approves changes', async () => {
  renderTab()

  await waitFor(() => {
    expect(screen.getByText('Alpha Guard')).toBeTruthy()
  })

  fireEvent.click(screen.getByRole('button', { name: /Alpha Guard/i }))

  await waitFor(() => {
    expect(screen.getByText('Approval required')).toBeTruthy()
    expect(screen.getByText('Publisher’s privacy policy')).toBeTruthy()
    expect(screen.getByText('Unknown field ignored')).toBeTruthy()
  })

  fireEvent.click(screen.getByRole('button', { name: 'Approve' }))

  await waitFor(() => {
    const calls = (globalThis.fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls
    expect(
      calls.some(([url, init]) => url.endsWith('/api/plugins/agent/alpha-guard/approve') && init?.method === 'POST'),
    ).toBe(true)
  })
})

test('previews and installs a plugin with hooks warning', async () => {
  renderTab()

  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Add plugin' })).toBeTruthy()
  })

  fireEvent.click(screen.getByRole('button', { name: 'Add plugin' }))

  const input = await screen.findByLabelText('Plugin source')
  fireEvent.change(input, { target: { value: 'github:acme/new-guard' } })
  fireEvent.click(screen.getByRole('button', { name: 'Preview' }))

  await waitFor(() => {
    expect(screen.getByText('New Guard')).toBeTruthy()
    expect(screen.getByText('Hooks run locally on this terminal')).toBeTruthy()
  })

  fireEvent.click(screen.getByRole('button', { name: 'Install' }))

  await waitFor(() => {
    const calls = (globalThis.fetch as unknown as { mock: { calls: [string, RequestInit?][] } }).mock.calls
    const installCall = calls.find(
      ([url, init]) => url.endsWith('/api/plugins/agent/install') && init?.method === 'POST',
    )
    expect(installCall).toBeTruthy()
    expect(JSON.parse(String(installCall?.[1]?.body))).toEqual({ previewId: 'prev-1' })
  })
})

test('UserMessage displays blocked plugin indicator and dims the bubble', () => {
  const blockedMessage: Message = {
    id: 'm-1',
    sessionId: 's-1',
    role: 'user',
    content: 'rm -rf /',
    attachments: [],
    blocked: { plugin: 'alpha-guard', reason: 'Dangerous prompt' },
    createdAt: 1,
    updatedAt: 1,
  }
  render(
    <ChatContext.Provider value={{ activeSession: null } as ChatContextValue}>
      <UserMessage message={blockedMessage} />
    </ChatContext.Provider>,
  )
  const status = screen.getByRole('status')
  expect(status.textContent).toBe('Blocked by alpha-guard: Dangerous prompt')
  expect(screen.getByText('rm -rf /').closest('[data-slot="bubble"]')?.className).toContain('opacity-60')
})
