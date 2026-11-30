import { afterEach, describe, expect, it } from 'vitest'
import { DeviceType, type IScopedLogger } from '@dominevo/types'
import { PersistedMatterDevices } from '../matter-persisted-devices.js'
import { buildMatterAdoptionProvider } from '../matter-adoption-provider.js'
import { MatterBrokerRegistry } from '../matter-broker-registry.js'
import { matterNodes } from '../matter-gateway.js'
import type {
  CommissionResult,
  MatterController,
  MatterControllerOptions,
  MatterNodeSnapshot,
} from '../matter-controller.js'
import { CommissionPhase, FABRIC_LEFT_ON_DEVICE_HINT } from '../matter-commission-progress.js'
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
  readonly listCalls: () => number
}

interface FakeOptions {
  /** The withdrawal itself: throws, or says the device kept the fabric slot. */
  readonly withdraw?: () => Promise<{ readonly fabricLeftOnDevice: boolean }>
  /** A read forced by the sweep reached the node. */
  readonly onRead?: () => void
}

function fakeController(
  nodes: () => readonly MatterNodeSnapshot[],
  options: FakeOptions = {},
  commissionedId = '7',
): FakeController {
  let starts = 0
  let listCalls = 0
  const removed: string[] = []
  return {
    starts: () => starts,
    removed: () => removed,
    listCalls: () => listCalls,
    start: async () => {
      starts += 1
    },
    stop: async () => undefined,
    commissionNode: async (): Promise<CommissionResult> => ({
      nodeId: commissionedId,
    }),
    listNodes: async () => {
      listCalls += 1
      return nodes()
    },
    getNode: async () => null,
    subscribe: () => () => undefined,
    subscribeEvents: () => () => undefined,
    invokeCommand: async () => undefined,
    removeNode: async (nodeId: string) => {
      removed.push(nodeId)
    },
    withdrawNode: async (nodeId: string) => {
      removed.push(nodeId)
      return options.withdraw !== undefined ? options.withdraw() : { fabricLeftOnDevice: false }
    },
    reinterviewNode: async () => null,
    readAttributes: async () => {
      options.onRead?.()
      return []
    },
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
    await registry.updateEntry('matter_001', {
      ...CONNECTION,
      wifiSsid: 'other',
    })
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
        reinterviewNode: async () => ({ changed: false, rebuiltChildren: 0 }),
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

const BRIDGE: MatterNodeSnapshot = {
  nodeId: '9',
  label: 'Acme Bridge',
  online: true,
  // An aggregator with nothing Dominevo maps to a device.
  endpoints: [{ endpointId: 1, clusterIds: [0x001d], deviceTypeIds: [14] }],
}

describe('an adoption never produces an empty container', () => {
  afterEach(() => {
    matterNodes.clear()
  })

  it('a node with nothing mappable is not adopted: unsupported-device, withdrawn', async () => {
    const adopted: MatterNodeSnapshot[] = []
    const controller = fakeController(() => [BRIDGE], {}, '9')
    const registry = new MatterBrokerRegistry(silentLogger(), {
      dataDir: '/tmp/matter-test',
      makeController: () => controller,
      onNodeCommissioned: async (_id, node) => {
        adopted.push(node)
      },
    })
    await registry.restore([{ id: 'matter_001', name: 'Fabric', connection: CONNECTION }])
    await expect(registry.commissionNode('matter_001', '34970112332')).rejects.toThrow(
      /unsupported-device/,
    )
    expect(adopted).toEqual([])
    expect(controller.removed()).toEqual(['9'])
    expect(registry.getCommissionProgress('matter_001')?.failure).toBe('unsupported-device')
    await registry.shutdown()
  })
})

describe('a withdrawal that cannot reach the device', () => {
  afterEach(() => {
    matterNodes.clear()
  })

  async function failedAdoption(withdraw: FakeOptions['withdraw']) {
    const controller = fakeController(() => [LOCK], {
      ...(withdraw ? { withdraw } : {}),
    })
    const registry = new MatterBrokerRegistry(silentLogger(), {
      dataDir: '/tmp/matter-test',
      makeController: () => controller,
      onNodeCommissioned: async () => {
        throw new Error('no Matter integration is linked to fabric matter_001')
      },
    })
    await registry.restore([{ id: 'matter_001', name: 'Fabric', connection: CONNECTION }])
    const before = controller.listCalls()
    await expect(registry.commissionNode('matter_001', '34970112332')).rejects.toThrow(
      /adoption-failed/,
    )
    return {
      controller,
      registry,
      listCallsDuring: () => controller.listCalls() - before,
    }
  }

  it('flags the fabric slot left on the device when the decommission says so', async () => {
    const { registry } = await failedAdoption(async () => ({
      fabricLeftOnDevice: true,
    }))
    const progress = registry.getCommissionProgress('matter_001')
    expect(progress?.fabricLeftOnDevice).toBe(true)
    expect(progress?.message).toContain(FABRIC_LEFT_ON_DEVICE_HINT)
    await registry.shutdown()
  })

  it('does not swallow a withdrawal that throws, and still republishes the inventory', async () => {
    const { registry, listCallsDuring } = await failedAdoption(async () => {
      throw new Error('session lost')
    })
    const progress = registry.getCommissionProgress('matter_001')
    expect(progress?.fabricLeftOnDevice).toBe(true)
    expect(progress?.message).toContain(FABRIC_LEFT_ON_DEVICE_HINT)
    // reconcile before the adoption and again after the failed withdrawal
    expect(listCallsDuring()).toBeGreaterThanOrEqual(2)
    await registry.shutdown()
  })

  it('a clean withdrawal carries no flag', async () => {
    const { registry } = await failedAdoption(undefined)
    expect(registry.getCommissionProgress('matter_001')?.fabricLeftOnDevice).toBeUndefined()
    await registry.shutdown()
  })
})

describe('the boot sweep adopts nodes commissioned before automatic adoption', () => {
  afterEach(() => {
    matterNodes.clear()
  })

  interface Sweep {
    readonly adopted: string[]
    readonly lines: string[]
    readonly controller: FakeController
    readonly registry: MatterBrokerRegistry
  }

  async function sweep(options: {
    readonly nodes: readonly MatterNodeSnapshot[]
    readonly isAdopted: (nodeId: string) => Promise<boolean>
    readonly adopt?: (node: MatterNodeSnapshot) => Promise<void>
    readonly onRead?: () => void
    /** Runs once the fabric started, while the sweep may still be waiting. */
    readonly afterStart?: () => void
  }): Promise<Sweep> {
    const adopted: string[] = []
    const lines: string[] = []
    const logger: IScopedLogger = {
      debug: (m, e) => void lines.push(`${m} ${JSON.stringify(e?.meta ?? {})}`),
      info: (m, e) => void lines.push(`${m} ${JSON.stringify(e?.meta ?? {})}`),
      warn: (m, e) => void lines.push(`${m} ${JSON.stringify(e?.meta ?? {})}`),
      error: () => undefined,
      child: () => logger,
      withTags: () => logger,
    }
    const controller = fakeController(() => options.nodes, {
      ...(options.onRead ? { onRead: options.onRead } : {}),
    })
    const registry = new MatterBrokerRegistry(logger, {
      dataDir: '/tmp/matter-test',
      makeController: () => controller,
      isNodeAdopted: (_id, nodeId) => options.isAdopted(nodeId),
      onNodeCommissioned: async (_id, node) => {
        adopted.push(node.nodeId)
        await options.adopt?.(node)
      },
    })
    await registry.restore([{ id: 'matter_001', name: 'Fabric', connection: CONNECTION }])
    options.afterStart?.()
    await registry.sweepsSettled()
    return { adopted, lines, controller, registry }
  }

  it('adopts an unadopted node once, logs the decision with its node id, leaves adopted ones', async () => {
    const other: MatterNodeSnapshot = { ...LOCK, nodeId: '8', label: 'Other' }
    const { adopted, lines, controller, registry } = await sweep({
      nodes: [LOCK, other],
      isAdopted: async (nodeId) => nodeId === '8',
    })
    expect(adopted).toEqual(['7'])
    expect(controller.removed()).toEqual([])
    expect(
      lines.some((l) => l.includes('sweep: node has no device') && l.includes('"nodeId":"7"')),
    ).toBe(true)
    expect(
      lines.some((l) => l.includes('sweep: node already adopted') && l.includes('"nodeId":"8"')),
    ).toBe(true)
    await registry.shutdown()
  })

  it('integration not ready: the node is kept, nothing is decommissioned, the next sweep retries', async () => {
    const { controller, lines, registry } = await sweep({
      nodes: [LOCK],
      isAdopted: async () => false,
      adopt: async () => {
        throw new Error('no Matter integration is linked to fabric matter_001')
      },
    })
    expect(controller.removed()).toEqual([])
    expect(
      lines.some((l) => l.includes('sweep: adoption failed') && l.includes('"nodeId":"7"')),
    ).toBe(true)
    await registry.shutdown()
  })

  it('an unmappable node is withdrawn, never adopted empty', async () => {
    const { adopted, controller, registry } = await sweep({
      nodes: [BRIDGE],
      isAdopted: async () => false,
    })
    expect(adopted).toEqual([])
    expect(controller.removed()).toEqual(['9'])
    await registry.shutdown()
  })

  it('when it cannot tell whether a node is adopted it touches nothing', async () => {
    const { adopted, controller, registry } = await sweep({
      nodes: [LOCK],
      isAdopted: async () => {
        throw new Error('device registry unavailable')
      },
    })
    expect(adopted).toEqual([])
    expect(controller.removed()).toEqual([])
    await registry.shutdown()
  })

  it('the registry is empty at sweep time but the persisted list has the node: no adoption', async () => {
    const persisted = new PersistedMatterDevices()
    let startReturned = false
    const { adopted, controller, registry } = await sweep({
      nodes: [LOCK],
      isAdopted: (nodeId) => persisted.isAdopted('matter_001', nodeId),
      afterStart: () => {
        // initialize() has returned and the kernel delivers the rows only now.
        startReturned = true
        persisted.record([
          {
            id: 5,
            stableId: 'matter:matter_001:7',
            type: DeviceType.Container,
            name: 'Serratura ingresso',
            location: null,
            disabled: false,
            parentDeviceId: null,
            config: { brokerId: 'matter_001', nodeId: '7' },
          },
        ])
      },
    })
    expect(startReturned).toBe(true)
    expect(adopted).toEqual([])
    expect(controller.removed()).toEqual([])
    await registry.shutdown()
  })

  it('a failed persisted read is "unknown": the node is skipped, never adopted', async () => {
    const persisted = new PersistedMatterDevices()
    const { adopted, controller, lines, registry } = await sweep({
      nodes: [LOCK],
      isAdopted: (nodeId) => persisted.isAdopted('matter_001', nodeId),
      afterStart: () => persisted.abandon('restore failed'),
    })
    expect(adopted).toEqual([])
    expect(controller.removed()).toEqual([])
    expect(lines.some((l) => l.includes('cannot tell if a node is adopted'))).toBe(true)
    await registry.shutdown()
  })

  it('a node with no interview data yet is read once, then adopted', async () => {
    let read = false
    const bare: MatterNodeSnapshot = { ...LOCK, endpoints: [] }
    const { adopted, registry } = await sweep({
      get nodes() {
        return read ? [LOCK] : [bare]
      },
      isAdopted: async () => false,
      onRead: () => {
        read = true
      },
    })
    expect(read).toBe(true)
    expect(adopted).toEqual(['7'])
    await registry.shutdown()
  })

  it('a node that stays silent is left as it is, never withdrawn', async () => {
    const bare: MatterNodeSnapshot = { ...LOCK, endpoints: [] }
    const { adopted, controller, registry } = await sweep({
      nodes: [bare],
      isAdopted: async () => false,
    })
    expect(adopted).toEqual([])
    expect(controller.removed()).toEqual([])
    await registry.shutdown()
  })
})
