/**
 * Loaded before every server test (bunfig.toml). Some pi code reads its folder from
 * `getAgentDir()` instead of the `agentDir` a desk is given, such as MCP's `mcp.json`. Point it at
 * an empty folder so tests never reach the real `~/.pi/agent` or start the MCP servers set up there.
 */
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

process.env.PI_CODING_AGENT_DIR = mkdtempSync(join(tmpdir(), 'agent-desk-pi-'))
