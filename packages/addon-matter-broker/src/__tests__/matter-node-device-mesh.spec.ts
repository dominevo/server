/** A Matter node device registers the device-mesh capability, bound to its broker's fabric view. */
import type { DeviceContext, IDeviceMeshProvider, IDeviceRuntimeState } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { MatterNodeDevice } from '../devices/matter-node-device.js'
import { matterNodes } from '../matter-gateway.js'
import { matterMesh } from '../matter-mesh.js'

function nodeContext(registered: Map<string, object>): DeviceContext {
  let runtime: IDeviceRuntimeState | null = null
  const ctx = {
    id: 7,
    stableId: 'matter:b1:1',
    parentDeviceId: null,
    deviceMeta: {
      id: 7,
      stableId: 'matter:b1:1',
      addonId: 'matter-broker',
      type: 'container',
      name: 'node',
      location: null,
      disabled: false,
      parentDeviceId: null,
      metadata: null,
    },
    persistedConfig: { brokerId: 'b1', nodeId: '1' },
    initialRuntimeState: {},
    eventBus: { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] },
    persistConfig: async () => {},
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: (cap: { name: string; runtimeState?: unknown }, provider: object) => {
      registered.set(cap.name, provider)
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    },
    logger: {
      debug: () => {},
      info: () => {},
      warn: () => {},
      error: () => {},
      child: () => ctx.logger,
      withTags: () => ctx.logger,
    },
    api: { deviceManager: {}, deviceState: { getCapSlice: { query: async () => null } } },
  } as unknown as DeviceContext
  return ctx
}

describe('MatterNodeDevice device-mesh registration', () => {
  it('registers device-mesh with all four methods', () => {
    const registered = new Map<string, object>()
    new MatterNodeDevice(nodeContext(registered))
    const mesh = registered.get('device-mesh')
    expect(mesh).toBeDefined()
    expect(Object.keys(mesh ?? {}).sort()).toEqual([
      'getFeatures',
      'getJoinState',
      'getNodeDiagnostics',
      'getTopology',
      'openJoin',
      'readNow',
      'refresh',
      'removeNode',
    ])
  })
})

interface Line {
  readonly level: 'info' | 'warn'
  readonly message: string
  readonly tags: unknown
}

function recordingLogger(lines: Line[]): DeviceContext['logger'] {
  const log = (level: 'info' | 'warn') => (message: string, extras?: { tags?: unknown }) => {
    lines.push({ level, message, tags: extras?.tags })
  }
  const logger = {
    debug: () => {},
    info: log('info'),
    warn: log('warn'),
    error: () => {},
    child: () => logger,
    withTags: () => logger,
  }
  return logger as unknown as DeviceContext['logger']
}

describe('MatterNodeDevice device-mesh join and remove', () => {
  beforeEach(() => {
    matterNodes.setNodes('b1', [{ nodeId: '5', label: 'plug', online: true, endpoints: [] }])
  })
  afterEach(() => {
    matterNodes.clear()
  })

  function meshOf(): IDeviceMeshProvider {
    const registered = new Map<string, object>()
    new MatterNodeDevice(nodeContext(registered))
    const mesh = registered.get('device-mesh')
    if (mesh === undefined) throw new Error('device-mesh was not registered')
    // The registered provider is the cap's own type; the map holds it as an object.
    return mesh as IDeviceMeshProvider
  }

  it('says honestly that Matter has no join window here but can remove a node', async () => {
    expect(await meshOf().getFeatures({ deviceId: 7 })).toEqual({
      supportsJoin: false,
      supportsRouterJoin: false,
      credentialKinds: [],
      supportsRemove: true,
      supportsForceRemove: false,
      supportsBlock: false,
      maxJoinDurationS: null,
    })
  })

  it('openJoin is refused by name, never a fake success; the join state is closed', async () => {
    const mesh = meshOf()
    await expect(mesh.openJoin({ deviceId: 7, durationS: 60 })).rejects.toThrow(
      /does not open a join window/,
    )
    expect(await mesh.getJoinState({ deviceId: 7 })).toEqual({
      open: false,
      closesAt: null,
      via: null,
      supportsRouterJoin: false,
    })
  })

  it('removeNode decommissions through the live controller of its broker', async () => {
    const removed: string[] = []
    matterMesh.attach(
      nodeContext(new Map()).logger,
      async () => [],
      async (brokerId, nodeId) => {
        removed.push(`${brokerId}/${nodeId}`)
      },
    )
    try {
      const mesh = meshOf()
      expect(await mesh.removeNode({ deviceId: 7, nodeKey: '5' })).toEqual({ removed: true })
      expect(removed).toEqual(['b1/5'])
      expect(await mesh.removeNode({ deviceId: 7, nodeKey: '5', force: true })).toMatchObject({
        removed: false,
        error: expect.stringMatching(/force/),
      })
      expect(removed).toHaveLength(1)
    } finally {
      matterMesh.detach()
    }
  })

  it('logs every outcome with the device tag, and refuses a key that is not a node of the fabric', async () => {
    const lines: Line[] = []
    matterMesh.attach(
      recordingLogger(lines),
      async () => [],
      async () => {},
    )
    try {
      const mesh = meshOf()
      await mesh.removeNode({ deviceId: 7, nodeKey: '5' })
      const refused = await mesh.removeNode({ deviceId: 7, nodeKey: 'thread:ab12' })
      expect(refused).toMatchObject({
        removed: false,
        error: expect.stringMatching(/not a Matter node/),
      })
      expect(lines.map((l) => `${l.level}:${l.message}`)).toEqual([
        'info:matter mesh: node removed',
        'warn:matter mesh: node removal refused',
      ])
      expect(lines.every((l) => JSON.stringify(l.tags) === '{"deviceId":7}')).toBe(true)
    } finally {
      matterMesh.detach()
    }
  })

  it('a decommission that fails is removed:false with the reason', async () => {
    matterMesh.attach(
      nodeContext(new Map()).logger,
      async () => [],
      async () => {
        throw new Error('node did not answer')
      },
    )
    try {
      expect(await meshOf().removeNode({ deviceId: 7, nodeKey: '5' })).toEqual({
        removed: false,
        error: 'node did not answer',
      })
    } finally {
      matterMesh.detach()
    }
  })

  it('without a live controller removeNode says so', async () => {
    expect(await meshOf().removeNode({ deviceId: 7, nodeKey: '5' })).toMatchObject({
      removed: false,
      error: expect.stringMatching(/controller/),
    })
  })
})

describe('MatterNodeDevice boot presence', () => {
  afterEach(() => {
    matterNodes.clear()
  })

  function statusOf(device: MatterNodeDevice): { online?: boolean; unknown?: true } | undefined {
    return device.runtimeState.getCapState('device-status')
  }

  it('keeps the unknown presumption while the node was never contacted (online null)', () => {
    matterNodes.setNodes('b1', [{ nodeId: '1', label: 'lock', online: null, endpoints: [] }])
    const device = new MatterNodeDevice(nodeContext(new Map()))
    expect(statusOf(device)?.unknown).toBe(true)
  })

  it('writes a real offline once the first attempt ended without a session', () => {
    matterNodes.setNodes('b1', [{ nodeId: '1', label: 'lock', online: false, endpoints: [] }])
    const device = new MatterNodeDevice(nodeContext(new Map()))
    expect(statusOf(device)?.unknown).toBeUndefined()
    expect(statusOf(device)?.online).toBe(false)
  })
})
