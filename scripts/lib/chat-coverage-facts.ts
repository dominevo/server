/** What the functions of the Chat and the capabilities really are, read from the code. */
import { METHOD_MCP_TOOLS } from '../../packages/types/src/generated/method-mcp-tools.js'
import { ALL_CAPABILITY_DEFINITIONS } from '../../packages/types/src/index.js'
import { CHANGE_METHODS } from '../../server/backend/src/core/home-change/ports.js'
import { READ_CAPS_OF_FUNCTION } from '../../server/backend/src/core/home-read/function-caps.js'
import type { CoverageFacts } from './chat-coverage-page.js'

/** The light functions are those that say whose data they answer with. */
const FUNCTIONS: CoverageFacts['functions'] = new Map(
  Object.values(METHOD_MCP_TOOLS).flatMap(({ tool, effect, data }) =>
    data !== undefined && effect !== 'write' ? [[tool, effect] as const] : [],
  ),
)

/** Which function proposes a command of which router. */
const FUNCTION_OF_ROUTER: Readonly<Record<string, string>> = {
  switch: 'home_switch',
  cover: 'home_cover',
  climateControl: 'home_temperature',
  scriptRunner: 'home_run',
  automationControl: 'home_run',
}
const kebab = (router: string): string => router.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)

/** The capabilities of a device a confirmed change calls; an Action (`actions.run`) is none of one device. */
function changedCaps(): ReadonlyMap<string, readonly string[]> {
  const routers = [...new Set(CHANGE_METHODS.map((method) => method.split('.')[0] ?? method))]
  const caps = routers
    .filter((router) => router !== 'actions')
    .map((router) => ({ name: FUNCTION_OF_ROUTER[router] ?? router, cap: kebab(router) }))
  return new Map(
    caps.map(({ name }) => [name, caps.filter((one) => one.name === name).map(({ cap }) => cap)]),
  )
}
const CAPS_OF: CoverageFacts['capsOf'] = new Map([...READ_CAPS_OF_FUNCTION, ...changedCaps()])

export function chatCoverageFacts(): CoverageFacts {
  return {
    deviceCaps: ALL_CAPABILITY_DEFINITIONS.filter(({ scope }) => scope === 'device').map(
      ({ name }) => name,
    ),
    functions: FUNCTIONS,
    capsOf: CAPS_OF,
  }
}
