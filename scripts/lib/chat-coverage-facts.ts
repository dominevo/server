/** What the functions of the Chat and the capabilities really are, read from the code. */
import { METHOD_MCP_TOOLS } from '../../packages/types/src/generated/method-mcp-tools.js'
import { ALL_CAPABILITY_DEFINITIONS } from '../../packages/types/src/index.js'
import { STATE_CAPS } from '../../server/backend/src/core/home-read/home-state.js'
import type { CoverageFacts } from './chat-coverage-page.js'

/** The light functions are those that say whose data they answer with. */
const FUNCTIONS: CoverageFacts['functions'] = new Map(
  Object.values(METHOD_MCP_TOOLS).flatMap(({ tool, effect, data }) =>
    data !== undefined && effect !== 'write' ? [[tool, effect] as const] : [],
  ),
)

export function chatCoverageFacts(): CoverageFacts {
  return {
    deviceCaps: ALL_CAPABILITY_DEFINITIONS.filter(({ scope }) => scope === 'device').map(
      ({ name }) => name,
    ),
    functions: FUNCTIONS,
    stateCaps: STATE_CAPS,
  }
}
