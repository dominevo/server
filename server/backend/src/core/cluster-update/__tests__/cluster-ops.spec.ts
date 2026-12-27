import { describe, expect, it, vi } from 'vitest'
import type { NodeServerStatus } from '@dominevo/types'
import { checkClusterUpdates, readClusterStatus, type ClusterOpsPorts } from '../cluster-ops.js'

const HUB = { id: 'hub', name: 'Hub', isHub: true, isOnline: true }
const AGENT = { id: 'agent-a', name: 'Agent A', isHub: false, isOnline: true }
const GONE = { id: 'agent-b', name: 'Agent B', isHub: false, isOnline: false }

const STATUS: NodeServerStatus = {
  runningVersion: '1.0.0',
  latestVersion: '1.1.0',
  updateAvailable: true,
  restartRequired: false,
}

function ports(over: Partial<ClusterOpsPorts> = {}): ClusterOpsPorts {
  return {
    readDirectory: async () => ({ nodes: [HUB, AGENT, GONE], complete: true }),
    isNodeRegistered: () => true,
    readCapabilityCount: (id) => (id === 'hub' ? 120 : id === 'agent-a' ? 37 : null),
    readPlatforms: async () =>
      new Map([
        ['hub', 'linux'],
        ['agent-a', 'darwin'],
        ['agent-b', 'win32'],
      ]),
    readServerStatus: async () => STATUS,
    readAlerts: async () => [],
    listAddonUpdates: async () => [],
    readInstallations: async () => ({ installations: [], unreachableNodeIds: [] }),
    readCliLatest: async () => ({ package: 'dominevo', latest: '2.0.0', checkedAt: 'now' }),
    logFailure: () => {},
    ...over,
  }
}

describe('readClusterStatus platform and capability count', () => {
  it('reports the platform from the hub history and the registry capability count per node', async () => {
    const out = await readClusterStatus(ports())
    const byId = new Map((out.nodes ?? []).map((n) => [n.id, n]))
    expect(byId.get('hub')).toMatchObject({ platform: 'linux', capabilityCount: 120 })
    expect(byId.get('agent-a')).toMatchObject({ platform: 'darwin', capabilityCount: 37 })
  })

  it('gives an offline node no count (null, never 0) and a node the registry has no manifest for the same', async () => {
    const read = vi.fn(() => 5)
    const out = await readClusterStatus(ports({ readCapabilityCount: read }))
    const gone = out.nodes?.find((n) => n.id === 'agent-b')
    expect(gone?.capabilityCount).toBeNull()
    expect(read).not.toHaveBeenCalledWith('agent-b')
    const none = await readClusterStatus(ports({ readCapabilityCount: () => null }))
    expect(none.nodes?.find((n) => n.id === 'agent-a')?.capabilityCount).toBeNull()
  })

  it('leaves the platform null with a fixed code when the history cannot be read, and never guesses', async () => {
    const out = await readClusterStatus(
      ports({
        readPlatforms: async () => {
          throw new Error('history store timed out on /data/db')
        },
      }),
    )
    expect(out.nodes?.every((n) => n.platform === null)).toBe(true)
    expect(out.unavailable['platforms']).toBe('timeout')
    const unknown = await readClusterStatus(ports({ readPlatforms: async () => new Map() }))
    expect(unknown.nodes?.every((n) => n.platform === null)).toBe(true)
  })
})

describe('readClusterStatus', () => {
  it('flags an online agent the hub holds no capabilities for, never the hub or an offline node', async () => {
    const out = await readClusterStatus(ports({ isNodeRegistered: () => false }))
    const byId = new Map((out.nodes ?? []).map((n) => [n.id, n]))
    expect(byId.get('agent-a')?.flags).toEqual(['online-but-capless'])
    expect(byId.get('agent-a')?.capabilitiesRegistered).toBe(false)
    expect(byId.get('hub')?.flags).toEqual([])
    expect(byId.get('hub')?.capabilitiesRegistered).toBeNull()
    expect(byId.get('agent-b')?.flags).toEqual([])
    expect(byId.get('agent-b')?.unreadable).toBe('offline')
    expect(byId.get('agent-b')?.serverVersion).toBeNull()
  })

  it('reads the cheap registry only: one status read per ONLINE node, no topology', async () => {
    const readServerStatus = vi.fn(async (_nodeId: string | null) => STATUS)
    await readClusterStatus(ports({ readServerStatus }))
    expect(readServerStatus.mock.calls.map((c) => c[0])).toEqual([null, 'agent-a'])
  })

  it('a failed node status is a fixed code, the text goes to the log, other nodes still answer', async () => {
    const logFailure = vi.fn()
    const out = await readClusterStatus(
      ports({
        logFailure,
        readServerStatus: async (id) => {
          if (id === 'agent-a') throw new Error('request timed out reaching 10.0.0.9 token=abc')
          return STATUS
        },
      }),
    )
    const a = out.nodes?.find((n) => n.id === 'agent-a')
    expect(a?.unreadable).toBe('timeout')
    expect(a?.serverVersion).toBeNull()
    expect(JSON.stringify(out)).not.toContain('10.0.0.9')
    expect(logFailure).toHaveBeenCalledWith('serverStatus:agent-a', expect.any(Error))
    expect(out.nodes?.find((n) => n.id === 'hub')?.serverVersion).toBe('1.0.0')
  })

  it('an unreadable directory is null with a reason, never an empty list', async () => {
    const out = await readClusterStatus(
      ports({
        readDirectory: async () => {
          throw new Error('boom')
        },
      }),
    )
    expect(out.nodes).toBeNull()
    expect(out.unavailable['nodes']).toBe('failed')
  })

  it('no alerts provider is unavailable, not zero alerts', async () => {
    const out = await readClusterStatus(ports({ readAlerts: async () => null }))
    expect(out.alerts).toBeNull()
    expect(out.unavailable['alerts']).toBe('unavailable')
  })

  it('counts active alerts, ranks by severity and says what it cut', async () => {
    const rows = [
      ...Array.from({ length: 12 }, (_, i) => ({
        severity: 'info',
        title: `i${i}`,
        status: 'active',
      })),
      { severity: 'critical', title: 'c', status: 'active' },
      { severity: 'critical', title: 'done', status: 'completed' },
    ]
    const out = await readClusterStatus(ports({ readAlerts: async () => rows }))
    expect(out.alerts?.active).toBe(13)
    expect(out.alerts?.top[0]).toEqual({ severity: 'critical', title: 'c' })
    expect(out.alerts?.top).toHaveLength(10)
    expect(out.alerts?.truncated).toBe(3)
  })

  it('cuts the node list and the update list, and says so', async () => {
    const many = Array.from({ length: 45 }, (_, i) => ({
      id: `n${i}`,
      name: `n${i}`,
      isHub: false,
      isOnline: false,
    }))
    const updates = Array.from({ length: 25 }, (_, i) => ({
      name: `@x/a${i}`,
      currentVersion: '1.0.0',
      latestVersion: '1.1.0',
      category: 'addon',
      isSystem: false,
    }))
    const out = await readClusterStatus(
      ports({
        readDirectory: async () => ({ nodes: many, complete: false }),
        listAddonUpdates: async () => updates,
      }),
    )
    expect(out.nodes).toHaveLength(40)
    expect(out.nodesTruncated).toBe(5)
    expect(out.nodesComplete).toBe(false)
    expect(out.addonsNeedingUpdate?.items).toHaveLength(20)
    expect(out.addonsNeedingUpdate?.truncated).toBe(5)
  })
})

describe('checkClusterUpdates', () => {
  it('a failed npm read is null with a code, not "up to date"', async () => {
    const out = await checkClusterUpdates(
      ports({
        readCliLatest: async () => {
          throw new Error('ECONNREFUSED registry')
        },
      }),
    )
    expect(out.cliLatest.latest).toBeNull()
    expect(out.unavailable['cliLatest']).toBe('unavailable')
  })

  it('an unreachable node in the installations read is reported, not read as no drift', async () => {
    const out = await checkClusterUpdates(
      ports({
        readInstallations: async () => ({ installations: [], unreachableNodeIds: ['agent-a'] }),
      }),
    )
    expect(out.unavailable['addonVersionsPerNode']).toBe('unavailable')
  })

  it('names the nodes that need a server update, are offline and drift behind the hub', async () => {
    const out = await checkClusterUpdates(
      ports({
        readInstallations: async () => ({
          installations: [
            { packageName: '@x/a', nodeId: 'hub', isHub: true, version: '2.0.0' },
            { packageName: '@x/a', nodeId: 'agent-a', isHub: false, version: '1.0.0' },
          ],
          unreachableNodeIds: [],
        }),
      }),
    )
    expect(out.summary.offline).toEqual(['agent-b'])
    expect(out.summary.nodesWithAddonDrift).toEqual(['agent-a'])
    expect(out.summary.serverUpdateNeeded).toContain('agent-a')
  })

  it('a docker node whose image contract is behind carries the wrapper verdict and its steps', async () => {
    const out = await checkClusterUpdates(
      ports({
        readServerStatus: async () => ({
          ...STATUS,
          wrapper: { kind: 'docker' },
          imageContract: {
            state: 'behind-patch',
            seedVersion: '1.0.0',
            imageVersion: '1.0.0',
            contractVersion: '1.1.0',
          },
        }),
      }),
    )
    const a = out.nodes?.find((n) => n.id === 'agent-a')
    expect(a?.wrapper).toMatchObject({ behind: true, kind: 'docker' })
    expect(a?.wrapper?.instructions.join(' ')).toContain('RECREATE')
    expect(out.summary.wrapperUpdateNeeded).toContain('agent-a')
  })
  it('claims nothing about the image of a node whose server compares it with npm (planning#1678)', async () => {
    const out = await checkClusterUpdates(
      ports({
        readServerStatus: async () => ({
          ...STATUS,
          wrapper: { kind: 'docker' },
          imageContract: {
            state: 'behind-patch',
            seedVersion: '1.0.0',
            contractVersion: '1.1.0',
          },
        }),
      }),
    )
    const a = out.nodes?.find((n) => n.id === 'agent-a')
    expect(a?.wrapper).toMatchObject({ behind: null, state: 'unknown', from: null, to: null })
    expect(a?.wrapper?.instructions).toEqual([])
    expect(out.summary.wrapperUpdateNeeded).toEqual([])
  })
})
