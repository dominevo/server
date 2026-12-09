import { afterEach, describe, expect, it, vi } from 'vitest'
import type { IScopedLogger } from '@dominevo/types'
import { buildMatterAdoptionProvider } from '../matter-adoption-provider.js'
import { MatterBrokerRegistry } from '../matter-broker-registry.js'
import { matterNodes } from '../matter-gateway.js'
import type { MatterController, MatterNodeSnapshot } from '../matter-controller.js'
import type { MatterConnection } from '../config.js'
import { MatterIntegrationManager } from '../matter-integration-manager.js'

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

const LEAVE_BOUND_MS = 50

const BEFORE: MatterNodeSnapshot = {
  nodeId: '7',
  label: 'Lock',
  online: true,
  endpoints: [{ endpointId: 1, clusterIds: [0x0101], deviceTypeIds: [10] }],
}
const AFTER: MatterNodeSnapshot = {
  ...BEFORE,
  endpoints: [...BEFORE.endpoints, { endpointId: 2, clusterIds: [0x0006], deviceTypeIds: [0x10a] }],
}

interface Fake extends MatterController {
  readonly interviewed: string[]
  readonly withdrawn: string[]
}

function fake(
  nodes: () => readonly MatterNodeSnapshot[],
  withdraw: (nodeId: string) => Promise<{ readonly fabricLeftOnDevice: boolean }>,
  interview: (nodeId: string) => MatterNodeSnapshot | null,
): Fake {
  const interviewed: string[] = []
  const withdrawn: string[] = []
  return {
    interviewed,
    withdrawn,
    start: async () => undefined,
    stop: async () => undefined,
    commissionNode: async () => ({ nodeId: '7' }),
    listNodes: async () => nodes(),
    getNode: async () => null,
    subscribe: () => () => undefined,
    subscribeEvents: () => () => undefined,
    invokeCommand: async () => undefined,
    removeNode: async () => undefined,
    withdrawNode: async (nodeId: string) => {
      withdrawn.push(nodeId)
      return withdraw(nodeId)
    },
    reinterviewNode: async (nodeId: string) => {
      interviewed.push(nodeId)
      return interview(nodeId)
    },
    readAttributes: async () => [],
    writeAttribute: async () => undefined,
    syncSubscriptions: async () => undefined,
  }
}

afterEach(() => {
  matterNodes.clear()
})

describe('resync is a real re-interview', () => {
  it('re-reads the node, refreshes the inventory and reports what changed', async () => {
    let current: MatterNodeSnapshot = BEFORE
    const controller = fake(
      () => [current],
      async () => ({ fabricLeftOnDevice: false }),
      () => {
        current = AFTER
        return AFTER
      },
    )
    const registry = new MatterBrokerRegistry(silentLogger(), {
      dataDir: '/tmp/matter-test',
      makeController: () => controller,
    })
    await registry.createEntry('Fabric', CONNECTION, { id: 'matter_001' })
    const provider = buildMatterAdoptionProvider({
      registry: {
        getNodesForBroker: (id) => matterNodes.getNodes(id),
        list: () => [{ id: 'matter_001', name: 'Fabric' }],
        has: () => true,
        reinterviewNode: (brokerId, nodeId) => registry.reinterviewNode(brokerId, nodeId),
      },
      getBrokerIdForIntegration: async () => 'matter_001',
      listAdoptedMatter: async () => [],
      removeDevice: async () => undefined,
      findDeviceConfig: async () => ({
        system: 'matter',
        brokerId: 'matter_001',
        nodeId: '7',
      }),
      logger: silentLogger(),
    })
    const result = await provider.resync({ camDeviceId: 5 })
    expect(controller.interviewed).toEqual(['7'])
    expect(result).toEqual({ changed: true, rebuiltChildren: 1 })
    expect(matterNodes.getNodes('matter_001')[0]?.endpoints).toHaveLength(2)
  })

  it('a node the gateway never held cannot be said to have changed', async () => {
    const controller = fake(
      () => [BEFORE],
      async () => ({ fabricLeftOnDevice: false }),
      () => AFTER,
    )
    const registry = new MatterBrokerRegistry(silentLogger(), {
      dataDir: '/tmp/matter-test',
      makeController: () => controller,
    })
    await registry.createEntry('Fabric', CONNECTION, { id: 'matter_001' })
    matterNodes.clear()
    const result = await registry.reinterviewNode('matter_001', '7')
    expect(result).toEqual({ changed: false, rebuiltChildren: 0 })
  })

  it('an unchanged node reports no change', async () => {
    const controller = fake(
      () => [BEFORE],
      async () => ({ fabricLeftOnDevice: false }),
      () => BEFORE,
    )
    const registry = new MatterBrokerRegistry(silentLogger(), {
      dataDir: '/tmp/matter-test',
      makeController: () => controller,
    })
    await registry.createEntry('Fabric', CONNECTION, { id: 'matter_001' })
    const result = await registry.reinterviewNode('matter_001', '7')
    expect(result).toEqual({ changed: false, rebuiltChildren: 0 })
  })
})

describe('removing a fabric leaves it on every node first', () => {
  it('withdraws each node and reports per node whether the fabric was left', async () => {
    const other: MatterNodeSnapshot = { ...BEFORE, nodeId: '8' }
    const controller = fake(
      () => [BEFORE, other],
      async (nodeId) => ({ fabricLeftOnDevice: nodeId === '8' }),
      () => null,
    )
    const registry = new MatterBrokerRegistry(silentLogger(), {
      dataDir: '/tmp/matter-test',
      makeController: () => controller,
    })
    await registry.createEntry('Fabric', CONNECTION, { id: 'matter_001' })
    const report = await registry.leaveFabric('matter_001')
    expect(controller.withdrawn.sort()).toEqual(['7', '8'])
    expect(report).toEqual([
      { nodeId: '7', fabricLeftOnDevice: false },
      { nodeId: '8', fabricLeftOnDevice: true },
    ])
  })

  it('a withdrawal that throws is reported as the fabric kept, and the others still run', async () => {
    const other: MatterNodeSnapshot = { ...BEFORE, nodeId: '8' }
    const controller = fake(
      () => [BEFORE, other],
      async (nodeId) => {
        if (nodeId === '7') throw new Error('unreachable')
        return { fabricLeftOnDevice: false }
      },
      () => null,
    )
    const registry = new MatterBrokerRegistry(silentLogger(), {
      dataDir: '/tmp/matter-test',
      makeController: () => controller,
    })
    await registry.createEntry('Fabric', CONNECTION, { id: 'matter_001' })
    const report = await registry.leaveFabric('matter_001')
    expect(report).toEqual([
      { nodeId: '7', fabricLeftOnDevice: true },
      { nodeId: '8', fabricLeftOnDevice: false },
    ])
  })
})

describe('a node that never answers the removal', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('does not stall the removal: past the bound the node is reported as keeping the fabric', async () => {
    vi.useFakeTimers()
    const other: MatterNodeSnapshot = { ...BEFORE, nodeId: '8' }
    const controller = fake(
      () => [BEFORE, other],
      (nodeId) =>
        nodeId === '7'
          ? new Promise<{ readonly fabricLeftOnDevice: boolean }>(() => undefined)
          : Promise.resolve({ fabricLeftOnDevice: false }),
      () => null,
    )
    const warns: { message: string; tags: unknown; meta: unknown }[] = []
    const logger = silentLogger()
    logger.warn = (message, ctx) => {
      warns.push({ message, tags: ctx?.tags, meta: ctx?.meta })
    }
    matterNodes.bindDevice('7', 4242)
    const registry = new MatterBrokerRegistry(logger, {
      dataDir: '/tmp/matter-test',
      makeController: () => controller,
      leaveTimeoutMs: LEAVE_BOUND_MS,
    })
    await registry.createEntry('Fabric', CONNECTION, { id: 'matter_001' })
    const pending = registry.leaveFabric('matter_001')
    await vi.advanceTimersByTimeAsync(LEAVE_BOUND_MS + 1)
    const timeoutWarn = warns.find((w) => w.message.includes('the fabric removal'))
    expect(timeoutWarn?.tags).toEqual({ deviceId: 4242 })
    expect(timeoutWarn?.meta).toMatchObject({ timeoutMs: LEAVE_BOUND_MS })
    expect(await pending).toEqual([
      { nodeId: '7', fabricLeftOnDevice: true },
      { nodeId: '8', fabricLeftOnDevice: false },
    ])
  })
})

describe('removing a fabric that is not running', () => {
  it('says the nodes could not leave it, instead of returning silently', async () => {
    const warns: string[] = []
    const logger: IScopedLogger = {
      ...silentLogger(),
      warn: (message: string) => {
        warns.push(message)
      },
      child: () => logger,
      withTags: () => logger,
    }
    const manager = new MatterIntegrationManager({
      id: 'matter_001',
      name: 'Fabric',
      connection: CONNECTION,
      dataDir: '/tmp/matter-test',
      logger,
      onConnected: () => undefined,
      onDisconnected: () => undefined,
      onNodesChanged: () => undefined,
      onAttributeReport: () => undefined,
    })
    expect(await manager.leaveFabric()).toEqual([])
    expect(warns.some((m) => m.includes('fabric not running'))).toBe(true)
  })
})
