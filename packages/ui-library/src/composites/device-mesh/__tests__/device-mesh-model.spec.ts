import { describe, expect, it } from 'vitest'
import type { MeshNode, MeshTopology } from '@dominevo/types'
import { lqiTone, meshStats, medianOf, parentRouterOf } from '../device-mesh-model'

const node = (over: Partial<MeshNode> & { nodeKey: string }): MeshNode => ({
  deviceId: null,
  label: over.nodeKey,
  transport: 'thread',
  role: 'end-device',
  power: 'mains',
  online: true,
  rssi: null,
  lqi: null,
  lastReadAt: null,
  ...over,
})

const topo = (nodes: MeshNode[], links: MeshTopology['links'] = []): MeshTopology => ({
  network: null,
  readAt: null,
  nodes,
  links,
})

describe('device-mesh model', () => {
  it('an unreported LQI is unknown, never poor', () => {
    expect(lqiTone(null)).toBe('unknown')
    expect(lqiTone(0)).toBe('poor')
    expect(lqiTone(200)).toBe('good')
    expect(lqiTone(120)).toBe('fair')
  })

  it('the median skips unknown values and is null over none', () => {
    expect(medianOf([])).toBeNull()
    const stats = meshStats(
      topo([
        node({ nodeKey: 'a', lqi: 100, role: 'router' }),
        node({ nodeKey: 'b', lqi: null, online: false }),
        node({ nodeKey: 'c', lqi: 200 }),
      ]),
    )
    expect(stats).toEqual({ nodes: 3, online: 2, routers: 1, medianLqi: 150 })
    expect(meshStats(topo([node({ nodeKey: 'x' })])).medianLqi).toBeNull()
  })

  it('the parent router is the routing peer with the best link', () => {
    const t = topo(
      [
        node({ nodeKey: 'leaf' }),
        node({ nodeKey: 'r1', role: 'router' }),
        node({ nodeKey: 'r2', role: 'router' }),
        node({ nodeKey: 'peer' }),
      ],
      [
        { from: 'leaf', to: 'r1', kind: 'neighbor', lqi: 90, rssi: null },
        { from: 'r2', to: 'leaf', kind: 'neighbor', lqi: 200, rssi: null },
        { from: 'leaf', to: 'peer', kind: 'neighbor', lqi: 255, rssi: null },
      ],
    )
    expect(parentRouterOf(t, 'leaf')?.nodeKey).toBe('r2')
    expect(parentRouterOf(t, 'peer')).toBeNull()
  })
})
