import { describe, expect, it } from 'vitest'
import {
  clusterVerdict,
  nodeCounts,
  nodeStatus,
  pendingUpdates,
  runnerCheckProblems,
  runnerHealth,
  serverUpdateStatus,
  serverUpdateTarget,
  storageHealth,
  type HealthInputs,
} from '../home/health-model.js'
import {
  parseNodeDirectory,
  parseServerStatus,
  parseStorageLocations,
  parseTopology,
  type NodeDirectory,
  type ServerStatus,
  type StorageLocation,
  type TopologyNode,
} from '../home/home-schemas.js'
import { RAW_AGENT, RAW_DIRECTORY, RAW_HUB, RAW_LOCATIONS, RAW_STATUS } from './fixtures.js'

function must<T>(value: T | null): T {
  if (value === null) throw new Error('the fixture did not parse')
  return value
}
const directory: NodeDirectory = must(parseNodeDirectory(RAW_DIRECTORY))
const topology: readonly TopologyNode[] = must(parseTopology([RAW_HUB, RAW_AGENT]))
const locations: readonly StorageLocation[] = must(parseStorageLocations(RAW_LOCATIONS))
const status: ServerStatus = must(parseServerStatus(RAW_STATUS))

describe('cluster health', () => {
  it('counts nodes and names the offline ones', () => {
    const counts = nodeCounts(directory)
    expect([counts.total, counts.online]).toEqual([3, 2])
    expect(counts.offline.map((n) => n.id)).toEqual(['agent-2'])
  })
  it('counts runners on online nodes and names the crashed one with its node', () => {
    const health = runnerHealth(topology)
    expect([health.total, health.running]).toEqual([2, 1])
    expect(health.problems).toEqual([
      { nodeId: 'agent-1', nodeName: 'Garage', runner: 'detection', state: 'crashed' },
    ])
  })
  it('a runner on an offline node is not a problem of its own', () => {
    const offline = topology.map((n) => (n.id === 'agent-1' ? { ...n, isOnline: false } : n))
    expect(runnerHealth(offline).problems).toEqual([])
  })
  it('orders storage fullest first, leaves out disabled locations and counts the unmeasured', () => {
    const health = storageHealth(locations)
    expect(health.measured.map((l) => [l.id, l.level])).toEqual([
      ['c', 'critical'],
      ['b', 'pressure'],
      ['a', 'ok'],
    ])
    expect(health.pressured.map((l) => l.id)).toEqual(['c', 'b'])
    expect(health.unmeasured).toBe(1)
  })
  it('separates installable addon updates from blocked ones', () => {
    const updates = [
      { name: 'a', currentVersion: '1', latestVersion: '2', blocked: false },
      { name: 'b', currentVersion: '1', latestVersion: '2', blocked: true },
    ]
    expect(pendingUpdates(updates)).toEqual({ addons: 1, blocked: 1 })
  })
  it('names the version a node can move to, or none', () => {
    expect(serverUpdateTarget(status)).toBe('1.5.0')
    expect(serverUpdateTarget({ ...status, updateAvailable: false })).toBeNull()
    expect(serverUpdateTarget({ ...status, updateAvailable: false, pendingVersion: '1.4.1' })).toBe(
      '1.4.1',
    )
  })
  it('a staged update reads as updating', () => {
    expect(serverUpdateStatus(status)).toBe('online')
    expect(serverUpdateStatus({ ...status, updateState: 'pending-restart' })).toBe('updating')
    expect(serverUpdateStatus({ ...status, restartRequired: true })).toBe('updating')
  })
  it('lists the runners the boot check says are not running', () => {
    expect(runnerCheckProblems(must(status.runners))).toEqual(['ml'])
  })
})

describe('the verdict', () => {
  const healthy: HealthInputs = {
    nodes: nodeCounts({ complete: true, nodes: directory.nodes.filter((n) => n.isOnline) }),
    runners: runnerHealth(topology.filter((n) => n.isHub)),
    storage: storageHealth(locations.filter((l) => l.id === 'a')),
  }
  it('is online only when every read answered and nothing is wrong', () => {
    expect(clusterVerdict(healthy)).toBe('online')
  })
  it('is unknown while a read has not answered, never online', () => {
    expect(clusterVerdict({ ...healthy, runners: null })).toBe('unknown')
    expect(clusterVerdict({ nodes: null, runners: null, storage: null })).toBe('unknown')
  })
  it('a known problem wins over an unanswered read', () => {
    expect(clusterVerdict({ nodes: nodeCounts(directory), runners: null, storage: null })).toBe(
      'degraded',
    )
    expect(clusterVerdict({ ...healthy, storage: storageHealth(locations) })).toBe('degraded')
    expect(clusterVerdict({ ...healthy, runners: runnerHealth(topology) })).toBe('failed')
  })
})

describe('one node', () => {
  const [hub, agent, attic] = directory.nodes
  it('is offline when the directory says so, whatever the last walk saw', () => {
    expect(nodeStatus(must(attic ?? null), topology[0] ?? null)).toBe('offline')
  })
  it('is degraded with a crashed runner, online otherwise', () => {
    expect(nodeStatus(must(agent ?? null), topology[1] ?? null)).toBe('degraded')
    expect(nodeStatus(must(hub ?? null), topology[0] ?? null)).toBe('online')
    expect(nodeStatus(must(hub ?? null), null)).toBe('online')
  })
})
