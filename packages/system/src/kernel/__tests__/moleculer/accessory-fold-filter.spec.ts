/**
 * A container that folded a child into itself (planning#1204) must not get that
 * child back from its own provider: the kernel reconcile drops any accessory
 * spec whose key is in the parent's durable `foldedChildKeys`, and spawns nothing
 * when it cannot read that list (D49). The register payload carries the fold the
 * device declares.
 */
import type {
  AccessoryChildSpec,
  AddonApi,
  ContainerFoldDeclaration,
  DeviceType,
  IDevice,
  IEventBus,
  IScopedLogger,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { CapabilityRegistry } from '../../capability-registry.js'
import { DeviceRegistry } from '../../device-registry.js'
import { createBrokerDeviceManagerApi } from '../../moleculer/device-cap-proxy.js'

const PARENT_ID = 7200
const PARENT_STABLE = 'matter-node-1'
const FOLD: ContainerFoldDeclaration = {
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- enum value in a test double
  type: 'lock' as DeviceType,
  primaryChildKey: 'ep1',
}

let nextId = 8200

function logger(): IScopedLogger {
  const l: IScopedLogger = {
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
    child: vi.fn(() => l),
    withTags: vi.fn(() => l),
  }
  return l
}

const bus: IEventBus = {
  emit: () => {},
  subscribe: () => () => {},
  getRecent: () => [],
}

function child(ctx: { id: number; stableId: string }): IDevice {
  const device = {
    id: ctx.id,
    stableId: ctx.stableId,
    parentDeviceId: null,
    type: 'sensor',
    name: ctx.stableId,
    online: true,
    features: [],
    config: {
      values: {},
      get: () => undefined,
      set: async () => {},
      setAll: async () => {},
    },
    removeDevice: async () => {},
    getSettingsUISchema: () => ({ sections: [] }),
    applySettingsPatch: async () => {},
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- test double
  return device as unknown as IDevice
}

function spec(suffix: string): AccessoryChildSpec {
  return {
    stableIdSuffix: suffix,
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- enum value in a test double
    meta: { type: 'sensor' as DeviceType, name: suffix },
    config: {},
    factory: (ctx) => child(ctx),
  }
}

interface Calls {
  readonly spawned: string[]
  readonly registers: Record<string, unknown>[]
}

async function run(declaresFold: boolean, loadParentMeta: () => unknown): Promise<Calls> {
  const calls: Calls = { spawned: [], registers: [] }
  const api = {
    deviceManager: new Proxy({} as Record<string, unknown>, {
      get(_t, method) {
        if (typeof method !== 'string') return undefined
        const handler = vi.fn(async (input: unknown) => {
          if (method === 'allocateDeviceId') {
            const stableId: unknown = Reflect.get(Object(input), 'stableId')
            if (typeof stableId === 'string') calls.spawned.push(stableId)
            return { id: nextId++ }
          }
          if (method === 'registerDevice' && typeof input === 'object' && input !== null) {
            calls.registers.push({ ...input })
          }
          if (method === 'loadMeta') {
            return Reflect.get(Object(input), 'deviceId') === PARENT_ID ? loadParentMeta() : null
          }
          if (method === 'loadRuntimeState' || method === 'loadConfig') return {}
          if (method === 'getChildren') return []
          return undefined
        })
        return { mutate: handler, query: handler }
      },
    }),
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- test double
  } as unknown as AddonApi
  const deviceApi = createBrokerDeviceManagerApi({
    api,
    addonId: 'provider-matter',
    nodeId: 'hub',
    logger: logger(),
    eventBus: bus,
    registry: new DeviceRegistry(),
    capabilityRegistry: new CapabilityRegistry(logger()),
  })
  const parent = {
    id: PARENT_ID,
    stableId: PARENT_STABLE,
    parentDeviceId: null,
    type: 'container',
    name: 'Door node',
    online: true,
    features: [],
    config: {
      values: {},
      get: () => undefined,
      set: async () => {},
      setAll: async () => {},
    },
    runtimeState: {
      getCapState: (cap: string) => (cap === 'feature-probe' ? { lastProbedAt: 1 } : undefined),
      subscribeCap: () => () => {},
    },
    removeDevice: async () => {},
    getSettingsUISchema: () => ({ sections: [] }),
    applySettingsPatch: async () => {},
    onProbe: async () => {},
    getAccessoryChildren: () => [spec('ep1'), spec('battery')],
    ...(declaresFold ? { getContainerFold: () => FOLD } : {}),
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- test double
  await deviceApi.register(parent as unknown as IDevice)
  return calls
}

describe('a folded child is not spawned again', () => {
  it('drops the spec whose key the parent folded, spawns the rest, and sends the declaration', async () => {
    const calls = await run(true, () => ({ foldedChildKeys: ['ep1'] }))

    expect(calls.spawned).toContain(`${PARENT_STABLE}-battery`)
    expect(calls.spawned).not.toContain(`${PARENT_STABLE}-ep1`)
    expect(calls.registers.some((r) => JSON.stringify(r['fold']) === JSON.stringify(FOLD))).toBe(
      true,
    )
  })

  it('spawns nothing when the folded keys cannot be read', async () => {
    const calls = await run(true, () => {
      throw new Error('hub busy')
    })

    expect(calls.spawned.filter((id) => id.startsWith(`${PARENT_STABLE}-`))).toEqual([])
  })

  it('a provider rolled back to a build with no declaration still does not spawn the folded child', async () => {
    const calls = await run(false, () => ({ foldedChildKeys: ['ep1'] }))

    expect(calls.spawned).toContain(`${PARENT_STABLE}-battery`)
    expect(calls.spawned).not.toContain(`${PARENT_STABLE}-ep1`)
    expect(calls.registers.every((r) => r['fold'] === undefined)).toBe(true)
  })

  it('a rolled-back provider spawns nothing when the stored keys cannot be read', async () => {
    const calls = await run(false, () => {
      throw new Error('hub busy')
    })

    expect(calls.spawned.filter((id) => id.startsWith(`${PARENT_STABLE}-`))).toEqual([])
  })

  it('a device that never folded spawns every child and sends no declaration', async () => {
    const calls = await run(false, () => ({}))

    expect(calls.spawned).toEqual(
      expect.arrayContaining([`${PARENT_STABLE}-ep1`, `${PARENT_STABLE}-battery`]),
    )
    expect(calls.registers.every((r) => r['fold'] === undefined)).toBe(true)
  })
})
