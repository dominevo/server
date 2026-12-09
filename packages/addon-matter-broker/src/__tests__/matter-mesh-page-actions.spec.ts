import { describe, expect, it, vi } from 'vitest'
import {
  MeshJoinUnsupportedError,
  MeshNetworkNotFoundError,
  MeshScanTracker,
  type IScopedLogger,
} from '@dominevo/types'
import { MatterClusterId } from '../matter-cluster-mapping.js'
import type { MatterAttributeReport, MatterNodeSnapshot } from '../matter-controller.js'
import { MatterNodeResolver } from '../matter-gateway.js'
import { MatterMeshNodeNotFoundError, MatterMeshService } from '../matter-mesh.js'
import { buildMatterMeshPageHandlers } from '../matter-mesh-page-actions.js'

const BROKER = 'matter_001'
const POWER = MatterClusterId.PowerSource
const GENERAL = MatterClusterId.GeneralDiagnostics
const FEATURE_MAP = 0xfffc

const SILENT: IScopedLogger = {
  debug: () => undefined,
  info: () => undefined,
  warn: () => undefined,
  error: () => undefined,
  child: () => SILENT,
  withTags: () => SILENT,
}

/** A resolver holding a mains router (node 1, device 11) and a battery lock (node 2, device 12). */
function fabric(): MatterNodeResolver {
  const resolver = new MatterNodeResolver()
  const snapshot = (nodeId: string, label: string): MatterNodeSnapshot => ({
    nodeId,
    label,
    online: true,
    endpoints: [
      { endpointId: 0, clusterIds: [] },
      { endpointId: 1, clusterIds: [POWER] },
    ],
  })
  resolver.setNodes(BROKER, [snapshot('1', 'Router'), snapshot('2', 'Lock')])
  resolver.bindDevice('1', 11)
  resolver.bindDevice('2', 12)
  resolver.recordAttribute(BROKER, {
    nodeId: '1',
    endpointId: 1,
    clusterId: POWER,
    attributeId: FEATURE_MAP,
    value: 0x1,
  })
  return resolver
}

interface Gate {
  readonly open: Promise<void>
  release(): void
}

function gate(): Gate {
  let release: () => void = () => undefined
  const open = new Promise<void>((resolve) => {
    release = resolve
  })
  return { open, release }
}

function setup(readGate?: Gate) {
  const mesh = new MatterMeshService(fabric())
  const removed: string[] = []
  mesh.attach(
    SILENT,
    async (_brokerId, nodeId): Promise<readonly MatterAttributeReport[]> => {
      await readGate?.open
      return [{ nodeId, endpointId: 0, clusterId: GENERAL, attributeId: 2, value: 3600 }]
    },
    async (_brokerId, nodeId) => {
      removed.push(nodeId)
    },
  )
  const handlers = buildMatterMeshPageHandlers({
    mesh,
    networks: () => [{ id: BROKER, name: 'Home fabric', connected: true }],
    scans: new MeshScanTracker(),
    now: () => 4242,
  })
  return { handlers, removed }
}

describe('Matter mesh page actions', () => {
  it('meshNetworks lists the fabrics the addon holds', async () => {
    const { handlers } = setup()
    expect(await handlers.meshNetworks({})).toEqual({
      networks: [{ id: BROKER, name: 'Home fabric', connected: true }],
    })
  })

  it('meshSnapshot reads the fabric topology, says join is unsupported and carries the clock', async () => {
    const { handlers } = setup()
    const snapshot = await handlers.meshSnapshot({ networkId: BROKER })
    expect(snapshot.topology.nodes.map((n) => n.nodeKey)).toEqual(['1', '2'])
    expect(snapshot.features).toMatchObject({ supportsJoin: false, supportsRemove: true })
    expect(snapshot.join.open).toBe(false)
    expect(snapshot.scan.running).toBe(false)
    expect(snapshot.serverNow).toBe(4242)
  })

  it('meshScanStart returns while the read is still pending; the snapshot then reports it done', async () => {
    const readGate = gate()
    const { handlers } = setup(readGate)
    const started = await handlers.meshScanStart({ networkId: BROKER })
    expect(started.scan.running).toBe(true)
    expect((await handlers.meshSnapshot({ networkId: BROKER })).scan.running).toBe(true)
    readGate.release()
    await vi.waitFor(async () => {
      const { scan } = await handlers.meshSnapshot({ networkId: BROKER })
      expect(scan).toMatchObject({
        running: false,
        error: null,
        result: { readNodes: 1, failedNodes: 0, skippedNodes: 1 },
      })
    })
  })

  it('meshNodeDiagnostics answers for a node and refuses one the fabric does not hold', async () => {
    const { handlers } = setup()
    expect((await handlers.meshNodeDiagnostics({ networkId: BROKER, nodeKey: '1' })).nodeKey).toBe(
      '1',
    )
    await expect(
      handlers.meshNodeDiagnostics({ networkId: BROKER, nodeKey: '99' }),
    ).rejects.toBeInstanceOf(MatterMeshNodeNotFoundError)
  })

  it('meshNodeDiagnostics says WHY a node has no figures, and clears the reason once it was read (D393)', async () => {
    const { handlers } = setup()
    const lock = await handlers.meshNodeDiagnostics({ networkId: BROKER, nodeKey: '2' })
    expect(lock.readAt).toBeNull()
    expect(lock.uptimeS).toBeNull()
    expect(lock.unreadReason).toMatch(/battery/)

    await handlers.meshScanStart({ networkId: BROKER })
    await vi.waitFor(async () => {
      const router = await handlers.meshNodeDiagnostics({ networkId: BROKER, nodeKey: '1' })
      expect(router.readAt).not.toBeNull()
      expect(router.unreadReason).toBeNull()
    })
  })

  it('meshNodeDiagnostics carries the error of a failed read', async () => {
    const mesh = new MatterMeshService(fabric())
    mesh.attach(
      SILENT,
      async () => {
        throw new Error('node timed out')
      },
      async () => undefined,
    )
    await mesh.refresh(BROKER)
    expect(mesh.diagnosticsOfNode(BROKER, '1').unreadReason).toContain('node timed out')
  })

  it('meshOpenJoin is refused by name: Matter commissions from its own flow', async () => {
    const { handlers } = setup()
    await expect(
      handlers.meshOpenJoin({ networkId: BROKER, durationS: 60 }),
    ).rejects.toBeInstanceOf(MeshJoinUnsupportedError)
  })

  it('meshRemoveNode decommissions a node through the controller', async () => {
    const { handlers, removed } = setup()
    expect(await handlers.meshRemoveNode({ networkId: BROKER, nodeKey: '2' })).toEqual({
      removed: true,
    })
    expect(removed).toEqual(['2'])
  })

  it('meshRemoveNode refuses a peer that is not a node, with the reason and no removal', async () => {
    const { handlers, removed } = setup()
    const result = await handlers.meshRemoveNode({ networkId: BROKER, nodeKey: 'thread-peer' })
    expect(result.removed).toBe(false)
    expect(result.error).toMatch(/not a Matter node/)
    expect(removed).toEqual([])
  })

  it('meshRemoveNode refuses force and block, which Matter does not have', async () => {
    const { handlers, removed } = setup()
    const result = await handlers.meshRemoveNode({
      networkId: BROKER,
      nodeKey: '2',
      force: true,
    })
    expect(result.removed).toBe(false)
    expect(removed).toEqual([])
  })

  it('every action refuses a fabric the addon does not hold', async () => {
    const { handlers } = setup()
    await expect(handlers.meshSnapshot({ networkId: 'nope' })).rejects.toBeInstanceOf(
      MeshNetworkNotFoundError,
    )
    await expect(handlers.meshScanStart({ networkId: 'nope' })).rejects.toBeInstanceOf(
      MeshNetworkNotFoundError,
    )
  })
})
