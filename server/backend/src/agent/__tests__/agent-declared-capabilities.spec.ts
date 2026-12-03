/**
 * An agent reports to the hub only the capabilities it DECLARES (`buildAgentOwnManifest`). A
 * capability that `AGENT_INFRA` boots but this list omits is invisible to the hub: a routed call
 * answers `Capability "<name>" not available on node "<agent>"` (planning#858, second gate).
 */
import { describe, expect, it } from 'vitest'
import { AGENT_DECLARED_CAPABILITIES } from '../agent-declared-capabilities.js'
import { resolveAgentInfraCapabilities } from '../agent-infra-capabilities.js'

describe('agent declared capabilities', () => {
  it.each([
    {},
    { DOMINEVO_AGENT_LOCAL_DATA_STORE: '1' },
  ])('declares every capability the agent infra plan boots (%o)', (env) => {
    const declared = new Set<string>(AGENT_DECLARED_CAPABILITIES.map((cap) => cap.name))
    const missing = resolveAgentInfraCapabilities(env)
      .map((cap) => cap.name)
      .filter((name) => !declared.has(name))
    expect(missing).toEqual([])
  })
})
