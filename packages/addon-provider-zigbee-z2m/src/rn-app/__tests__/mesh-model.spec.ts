import { describe, expect, it } from 'vitest'
import type { MeshFeatures, MeshNode, MeshPageSnapshot, MeshTopology } from '@dominevo/types'
import {
  defaultJoinSeconds,
  joinChoices,
  joinSecondsLeft,
  lqiTone,
  medianOf,
  MESH_POLL_BUSY_MS,
  MESH_POLL_IDLE_MS,
  meshStats,
  nodeState,
  parentLabelOf,
  parentRouterOf,
  pollIntervalMs,
  productText,
  selectNetwork,
  sortNodes,
} from '../mesh-model.js'

function node(partial: Partial<MeshNode> & Pick<MeshNode, 'nodeKey'>): MeshNode {
  return {
    deviceId: null,
    label: partial.nodeKey,
    transport: 'zigbee',
    role: 'end-device',
    power: 'mains',
    online: true,
    rssi: null,
    lqi: null,
    lastReadAt: null,
    ...partial,
  }
}

const FEATURES: MeshFeatures = {
  supportsJoin: true,
  supportsRouterJoin: true,
  credentialKinds: [],
  supportsRemove: true,
  supportsForceRemove: true,
  supportsBlock: true,
  maxJoinDurationS: 254,
}

const TOPOLOGY: MeshTopology = {
  network: null,
  readAt: null,
  nodes: [
    node({ nodeKey: 'coord', role: 'coordinator', lqi: null }),
    node({ nodeKey: 'r1', role: 'router', lqi: 200, label: 'Hall plug' }),
    node({ nodeKey: 'r2', role: 'router', lqi: 90, label: 'Kitchen plug' }),
    node({ nodeKey: 'leaf', lqi: 40, label: 'Door sensor', online: false }),
  ],
  links: [
    { from: 'leaf', to: 'r2', kind: 'neighbor', lqi: 120, rssi: null },
    { from: 'r1', to: 'leaf', kind: 'neighbor', lqi: 60, rssi: null },
    { from: 'leaf', to: 'coord', kind: 'neighbor', lqi: 250, rssi: null },
  ],
}

describe('link quality', () => {
  it('tones at the thresholds and never turns a missing LQI into a number', () => {
    expect(lqiTone(170)).toBe('good')
    expect(lqiTone(169)).toBe('fair')
    expect(lqiTone(85)).toBe('fair')
    expect(lqiTone(84)).toBe('poor')
    expect(lqiTone(null)).toBe('unknown')
    expect(medianOf([])).toBeNull()
    expect(medianOf([10, 30])).toBe(20)
  })

  it('counts only a node that said it is online as online', () => {
    const stats = meshStats({
      ...TOPOLOGY,
      nodes: [...TOPOLOGY.nodes, node({ nodeKey: 'ghost', online: null })],
    })
    expect(stats).toEqual({ nodes: 5, online: 3, routers: 3, medianLqi: 90 })
  })
})

describe('parent router', () => {
  it('is the routing peer with the best link, a coordinator counting as one', () => {
    expect(parentRouterOf(TOPOLOGY, 'leaf')?.nodeKey).toBe('coord')
  })
  it('is absent for a node no router reports a link to, and for the coordinator itself', () => {
    expect(parentRouterOf(TOPOLOGY, 'r1')).toBeNull()
    const coord = TOPOLOGY.nodes[0]
    if (coord === undefined) throw new Error('fixture')
    expect(parentLabelOf(TOPOLOGY, coord)).toBeNull()
  })
})

describe('node list', () => {
  it('puts what needs attention first, then reads alphabetically', () => {
    const rows = sortNodes([
      node({ nodeKey: 'b', label: 'B', online: true }),
      node({ nodeKey: 'a', label: 'A', online: true }),
      node({ nodeKey: 'u', label: 'U', online: null }),
      node({ nodeKey: 'z', label: 'Z', online: false }),
    ])
    expect(rows.map((n) => n.nodeKey)).toEqual(['z', 'u', 'a', 'b'])
  })
  it('keeps unknown apart from offline', () => {
    expect(nodeState(null)).toBe('unknown')
    expect(nodeState(false)).toBe('offline')
  })
  it('builds the product line from whichever side knows it', () => {
    const n = node({ nodeKey: 'x', vendor: 'IKEA', model: 'E1524' })
    expect(productText(undefined, n)).toBe('IKEA E1524')
    expect(productText({ manufacturer: 'Aqara', model: 'WSDCGQ11LM' }, n)).toBe('Aqara WSDCGQ11LM')
    expect(productText(undefined, node({ nodeKey: 'y' }))).toBeNull()
  })
})

describe('permit join', () => {
  it('counts down on the server clock and never goes negative', () => {
    expect(joinSecondsLeft(null, 0)).toBeNull()
    expect(joinSecondsLeft(10_500, 10_000)).toBe(1)
    expect(joinSecondsLeft(10_000, 20_000)).toBe(0)
  })
  it('offers windows the network accepts and defaults to two minutes', () => {
    expect(joinChoices(FEATURES)).toEqual([30, 60, 120, 254])
    expect(joinChoices({ ...FEATURES, maxJoinDurationS: 90 })).toEqual([30, 60, 90])
    expect(defaultJoinSeconds(FEATURES)).toBe(120)
    expect(defaultJoinSeconds({ ...FEATURES, maxJoinDurationS: 60 })).toBe(60)
  })
})

describe('polling and network pick', () => {
  const snapshot = (scan: boolean, join: boolean): MeshPageSnapshot => ({
    topology: TOPOLOGY,
    features: FEATURES,
    join: { open: join, closesAt: null, via: null, supportsRouterJoin: true },
    scan: { running: scan, startedAt: null, finishedAt: null, result: null, error: null },
    serverNow: 0,
  })
  it('polls fast while something moves and slowly otherwise', () => {
    expect(pollIntervalMs(snapshot(true, false))).toBe(MESH_POLL_BUSY_MS)
    expect(pollIntervalMs(snapshot(false, true))).toBe(MESH_POLL_BUSY_MS)
    expect(pollIntervalMs(snapshot(false, false))).toBe(MESH_POLL_IDLE_MS)
  })
  it('shows the picked network, else the first connected, else the first', () => {
    const nets = [
      { id: 'a', name: 'A', connected: false },
      { id: 'b', name: 'B', connected: true },
    ]
    expect(selectNetwork(nets, 'a')?.id).toBe('a')
    expect(selectNetwork(nets, null)?.id).toBe('b')
    expect(selectNetwork([nets[0]!], 'zzz')?.id).toBe('a')
    expect(selectNetwork([], null)).toBeUndefined()
  })
})
