/**
 * computeTopology — an agent's core process reports its own RSS (it used to be
 * a hard 0, so the largest process on a Mac agent could not be attributed), and
 * a node whose memory read failed is `null`, never 0 or 100 (D393).
 */
import { describe, expect, it } from 'vitest'
import { computeTopology } from '../../api/core/cap-providers'

function agent(status: {
  memoryPercent: number | null
  cpuPercent?: number | null
  processRssBytes?: number | null
}) {
  return {
    info: {
      id: 'mac',
      name: 'mac',
      hostname: 'mac',
      platform: 'darwin',
      arch: 'arm64',
      cpuModel: null,
      cpuCores: 8,
      memoryMB: 16384,
      pythonRuntimes: [],
    },
    status: { cpuPercent: 1, ...status },
    isHub: false,
    isOnline: true,
    connectedSince: Date.now(),
    subProcesses: [],
    agentAddons: [],
    localIps: [],
  }
}

async function topologyOf(
  node: Omit<ReturnType<typeof agent>, 'connectedSince'> & {
    connectedSince: number | null
    unreported?: true
  },
  history: readonly object[] = [],
) {
  const registry = { listNodes: async () => [node], getClusterNodeHistory: async () => history }
  // @ts-expect-error -- structural test double for AgentRegistryService
  const rows = await computeTopology(registry)
  return rows[0]!
}

describe('computeTopology — core process memory', () => {
  it('reports the agent core RSS from $agent.status', async () => {
    const row = await topologyOf(agent({ memoryPercent: 61, processRssBytes: 1_300_000_000 }))
    expect(row.processes[0]?.memoryRss).toBe(1_300_000_000)
    expect(row.memoryPercent).toBe(61)
  })

  it('a failed memory read is null, not 0', async () => {
    const row = await topologyOf(agent({ memoryPercent: null }))
    expect(row.memoryPercent).toBeNull()
  })

  it('a processor nobody measured is null, not 0', async () => {
    const row = await topologyOf(agent({ memoryPercent: 61, cpuPercent: null }))
    expect(row.cpuPercent).toBeNull()
  })

  it('an online agent that did not tell what it is keeps its last-known row, online', async () => {
    const silent = agent({ memoryPercent: null, cpuPercent: null })
    const row = await topologyOf({ ...silent, connectedSince: null, unreported: true }, [
      {
        id: 'mac',
        name: 'Studio',
        hostname: 'studio.local',
        platform: 'darwin',
        arch: 'arm64',
        cpuModel: 'M4',
        cpuCores: 10,
        memoryMB: 32768,
        engines: ['onnx'],
        isHub: false,
        localIps: ['192.0.2.7'],
        addonIds: ['pipeline-runner'],
        lastActive: 1,
      },
    ])
    expect(row).toMatchObject({
      name: 'Studio',
      cpuCores: 10,
      isOnline: true,
      cpuPercent: null,
      uptime: null,
      localIps: ['192.0.2.7'],
    })
    expect(row.processes[0]?.uptimeSeconds).toBe(0)
    expect(row.addons.map(({ id }) => id)).toEqual(['pipeline-runner'])
  })
})
