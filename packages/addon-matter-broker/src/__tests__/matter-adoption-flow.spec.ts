import { afterEach, describe, expect, it } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import { buildMatterAdoptionProvider } from '../matter-adoption-provider.js'
import { MatterBrokerRegistry } from '../matter-broker-registry.js'
import { matterNodes } from '../matter-gateway.js'
import type {
  CommissionResult,
  MatterController,
  MatterControllerOptions,
  MatterNodeSnapshot,
} from '../matter-controller.js'
import { CommissionPhase } from '../matter-commission-progress.js'
import type { MatterConnection } from '../config.js'

function silentLogger(): IScopedLogger {
  const logger: IScopedLogger = {
    debug: () => undefined,
    info: () => undefined,
    warn: () => undefined,
    error: () => undefined,
    child: () => logger,
    withTags: () => logger,
  }
  return logger
}

const CONNECTION: MatterConnection = {
  threadDataset: '',
  wifiSsid: '',
  wifiPassword: '',
  reconcileIntervalMs: 300_000,
}

const LOCK: MatterNodeSnapshot = {
  nodeId: '7',
  label: 'Acme Lock',
  online: true,
  endpoints: [{ endpointId: 1, clusterIds: [0x0101], deviceTypeIds: [10] }],
}

interface FakeController extends MatterController {
  readonly starts: () => number
  readonly removed: () => readonly string[]
}

function fakeController(nodes: () => readonly MatterNodeSnapshot[]): FakeController {
  let starts = 0
  const removed: string[] = []
  return {
    starts: () => starts,
    removed: () => removed,
    start: async () => {
      starts += 1
    },
    stop: async () => undefined,
    commissionNode: async (): Promise<CommissionResult> => ({ nodeId: '7' }),
    listNodes: async () => nodes(),
    getNode: async () => null,
    subscribe: () => () => undefined,
    subscribeEvents: () => () => undefined,
    invokeCommand: async () => undefined,
    removeNode: async (nodeId: string) => {
      removed.push(nodeId)
    },
    readAttributes: async () => [],
    syncSubscriptions: async () => undefined,
  }
}

describe('a Matter fabric starts exactly once per runner boot', () => {
  afterEach(() => {
    matterNodes.clear()
  })

  it('restore followed by the boot-time reapply of the same settings does not restart the controller', async () => {
    const controllers: FakeController[] = []
    const registry = new MatterBrokerRegistry(silentLogger(), {
      dataDir: '/tmp/matter-test',
      makeController: (_options: MatterControllerOptions) => {
        const controller = fakeController(() => [])
        controllers.push(controller)
        return controller
      },
    })
    await registry.restore([{ id: 'matter_001', name: 'Fabric', connection: CONNECTION }])
    // What `RecordIntegrationInstances.reapply()` triggers at boot for every instance.
    await registry.updateEntry('matter_001', { ...CONNECTION })
    expect(controllers).toHaveLength(1)
    expect(controllers[0]?.starts()).toBe(1)
    await registry.shutdown()
  })

  it('a really changed connection still restarts it', async () => {
    const controllers: FakeController[] = []
    const registry = new MatterBrokerRegistry(silentLogger(), {
      dataDir: '/tmp/matter-test',
      makeController: () => {
        const controller = fakeController(() => [])
        controllers.push(controller)
        return controller
      },
    })
    await registry.restore([{ id: 'matter_001', name: 'Fabric', connection: CONNECTION }])
    await registry.updateEntry('matter_001', { ...CONNECTION, wifiSsid: 'other' })
    expect(controllers.map((c) => c.starts())).toEqual([1, 1])
    await registry.shutdown()
  })
})

describe('commissioning adopts the node by itself', () => {
  afterEach(() => {
    matterNodes.clear()
  })

  function registryAdopting(adopt: (brokerId: string, node: MatterNodeSnapshot) => Promise<void>) {
    const controller = fakeController(() => [LOCK])
    const registry = new MatterBrokerRegistry(silentLogger(), {
      dataDir: '/tmp/matter-test',
      makeController: () => controller,
      onNodeCommissioned: adopt,
    })
    return { registry, controller }
  }

  it('adopts the interviewed node with its real name and endpoints, then reports Done', async () => {
    const adopted: MatterNodeSnapshot[] = []
    const { registry } = registryAdopting(async (_brokerId, node) => {
      adopted.push(node)
    })
    await registry.restore([{ id: 'matter_001', name: 'Fabric', connection: CONNECTION }])
    await registry.commissionNode('matter_001', '34970112332')
    expect(adopted.map((n) => [n.label, n.endpoints.length])).toEqual([['Acme Lock', 1]])
    expect(registry.getCommissionProgress('matter_001')?.phase).toBe(CommissionPhase.Done)
    await registry.shutdown()
  })

  it('an adoption that fails removes the node again and fails the commissioning with the reason', async () => {
    const { registry, controller } = registryAdopting(async () => {
      throw new Error('no Matter integration is linked to fabric matter_001')
    })
    await registry.restore([{ id: 'matter_001', name: 'Fabric', connection: CONNECTION }])
    await expect(registry.commissionNode('matter_001', '34970112332')).rejects.toThrow(
      /adoption-failed.*no Matter integration is linked/,
    )
    expect(controller.removed()).toEqual(['7'])
    const progress = registry.getCommissionProgress('matter_001')
    expect(progress?.phase).toBe(CommissionPhase.Failed)
    expect(progress?.failure).toBe('adoption-failed')
    await registry.shutdown()
  })
})

describe('the Matter adoption provider has no commissioned-but-unadopted candidate', () => {
  function providerOver(nodes: readonly MatterNodeSnapshot[], adoptedNodeIds: readonly string[]) {
    return buildMatterAdoptionProvider({
      registry: {
        getNodesForBroker: () => nodes,
        list: () => [{ id: 'matter_001', name: 'Fabric' }],
        has: () => true,
      },
      getBrokerIdForIntegration: async () => 'matter_001',
      listAdoptedMatter: async () =>
        adoptedNodeIds.map((nodeId, index) => ({
          id: 100 + index,
          config: { system: 'matter', brokerId: 'matter_001', nodeId },
        })),
      removeDevice: async () => undefined,
      findDeviceConfig: async () => null,
      logger: silentLogger(),
    })
  }

  it('lists only nodes that are already adopted', async () => {
    const other: MatterNodeSnapshot = { ...LOCK, nodeId: '8', label: 'Other' }
    const provider = providerOver([LOCK, other], ['7'])
    const { candidates } = await provider.listCandidates({
      integrationId: 'int_1',
      page: 0,
      pageSize: 50,
    })
    expect(candidates.map((c) => c.childNativeId)).toEqual(['7'])
  })

  it('refuses a manual adopt and says why', async () => {
    const provider = providerOver([LOCK], [])
    await expect(provider.adopt({ integrationId: 'int_1', childNativeIds: ['7'] })).rejects.toThrow(
      /adopted automatically/,
    )
  })
})
