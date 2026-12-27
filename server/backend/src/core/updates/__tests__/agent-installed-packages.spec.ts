import { describe, expect, it } from 'vitest'
import { type AgentStatusBroker, fetchAgentInstalledPackages } from '../agent-installed-packages.js'

function answering(reply: unknown): AgentStatusBroker {
  return { call: async <T>(): Promise<T> => reply as T }
}
const ADDON = { id: 'x', status: 'running', version: '1.0.0', packageName: '@example/addon-x' }

describe('what an agent says it has installed (planning#1678)', () => {
  it('is complete when the agent says so, also with nothing in it', async () => {
    const roster = await fetchAgentInstalledPackages(
      answering({ addonsComplete: true, addons: [] }),
      'agent-a',
    )
    expect(roster).toEqual({ packages: [], complete: true })
  })

  it('is what it is, and not complete, while the agent loads', async () => {
    const roster = await fetchAgentInstalledPackages(
      answering({ addonsComplete: false, addons: [ADDON] }),
      'agent-a',
    )
    expect(roster).toEqual({
      packages: [{ name: '@example/addon-x', version: '1.0.0' }],
      complete: false,
    })
  })

  it('from an older agent, is no answer when it is empty', async () => {
    expect((await fetchAgentInstalledPackages(answering({ addons: [] }), 'a')).complete).toBe(false)
    expect((await fetchAgentInstalledPackages(answering({ addons: [ADDON] }), 'a')).complete).toBe(
      true,
    )
  })
})
