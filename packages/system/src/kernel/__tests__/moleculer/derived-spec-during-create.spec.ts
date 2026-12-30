/**
 * A device that re-derives its config while it is still being created (its `onActivate` runs inside the
 * register) is rebuilt from it as soon as the creation ends, not at the next restart (planning#1462).
 */
import {
  DeviceType,
  type AccessoryChildSpec,
  type AddonApi,
  type DeviceConstructor,
  type DeviceContext,
  type IDevice,
  type IEventBus,
  type IScopedLogger,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { CapabilityRegistry } from '../../capability-registry.js'
import { DeviceRegistry } from '../../device-registry.js'
import { createBrokerDeviceManagerApi } from '../../moleculer/device-cap-proxy.js'

function makeLogger(): IScopedLogger {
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

const bus: IEventBus = { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] }

/** The hub's device manager: ids by stable id, one config row per device. */
function world() {
  const ids = new Map<string, number>()
  const rows = new Map<number, Record<string, unknown>>()
  const flags = { failRebuildLoad: false }
  const loads = new Map<number, number>()
  const answer = (method: string, input: unknown): unknown => {
    const field = (name: string): unknown => Reflect.get(Object(input), name)
    const id = Number(field('deviceId'))
    if (method === 'allocateDeviceId') {
      const stableId = String(field('stableId'))
      ids.set(stableId, ids.get(stableId) ?? 500 + ids.size)
      return { id: ids.get(stableId) }
    }
    if (method === 'loadMeta') return null
    if (method === 'loadRuntimeState') {
      loads.set(id, (loads.get(id) ?? 0) + 1)
      if (flags.failRebuildLoad && loads.get(id) === 2) throw new Error('store busy')
      return {}
    }
    if (method === 'loadConfig') return rows.get(id) ?? {}
    if (method === 'persistConfig') rows.set(id, { ...Object(field('data')) })
    return method === 'getChildren' ? [] : undefined
  }
  const api = {
    deviceManager: new Proxy(
      {},
      {
        get: (_t, method) => {
          if (typeof method !== 'string') return undefined
          const fn = vi.fn(async (input: unknown) => answer(method, input))
          return { mutate: fn, query: fn }
        },
      },
    ),
    // Documented type boundary: a recording double at the generated AddonApi seam.
  } as unknown as AddonApi
  const registry = new DeviceRegistry()
  const logger = makeLogger()
  const devices = createBrokerDeviceManagerApi({
    api,
    addonId: 'provider-generic',
    nodeId: 'hub',
    logger,
    eventBus: bus,
    registry,
    capabilityRegistry: new CapabilityRegistry(makeLogger()),
  })
  return { devices, registry, rows, flags, logger }
}

/** A device that finds out what it is made of when it activates, like a board that was just read. */
function deviceOf(
  w: ReturnType<typeof world>,
  ctx: DeviceContext,
  children: readonly AccessoryChildSpec[] = [],
): IDevice {
  const device = {
    id: ctx.id,
    stableId: ctx.stableId,
    parentDeviceId: ctx.parentDeviceId ?? null,
    type: DeviceType.Container,
    name: String(ctx.persistedConfig?.['parts'] ?? 'unread'),
    online: true,
    features: [],
    config: { values: {}, get: () => undefined, set: async () => {}, setAll: async () => {} },
    runtimeState: {
      getCapState: (cap: string) => (cap === 'feature-probe' ? { lastProbedAt: 1 } : undefined),
      subscribeCap: () => () => {},
    },
    removeDevice: async () => {},
    getSettingsUISchema: () => ({ sections: [] }),
    applySettingsPatch: async () => {},
    onProbe: async () => {},
    getAccessoryChildren: () => children,
    onActivate: async () => {
      await w.devices.applyDerivedSpec(ctx.id, { config: { parts: 'one relay' } })
    },
  }
  // Documented type boundary: a structural device double.
  return device as unknown as IDevice
}

function classOf(w: ReturnType<typeof world>, children: readonly AccessoryChildSpec[] = []) {
  function Device(ctx: DeviceContext): IDevice {
    return deviceOf(w, ctx, children)
  }
  // Documented type boundary: a factory used with `new`, narrowed to the constructor type.
  return Device as unknown as DeviceConstructor<IDevice>
}

describe('a derived config that arrives while the device is being created', () => {
  it('rebuilds the device when the creation ends, and create answers the live one', async () => {
    const w = world()
    const device = await w.devices.create('board-1', classOf(w), {})
    expect(w.rows.get(device.id)).toEqual({ parts: 'one relay' })
    expect(device.name).toBe('one relay')
    expect(w.registry.getById(device.id)).toBe(device)
  })

  it('does the same for a child its parent spawns', async () => {
    const w = world()
    const child: AccessoryChildSpec = {
      stableIdSuffix: 'relay',
      meta: { type: DeviceType.Container, name: 'Relay' },
      config: {},
      factory: (ctx) => deviceOf(w, ctx),
    }
    const parent = await w.devices.create('board-1', classOf(w, [child]), { parts: 'one relay' })
    expect((await w.devices.getChildren(parent.id)).map((d) => d.name)).toEqual(['one relay'])
  })

  it('keeps the live device and says so when the rebuild cannot be loaded', async () => {
    const w = world()
    w.flags.failRebuildLoad = true
    const device = await w.devices.create('board-1', classOf(w), {})
    expect(device.name).toBe('unread')
    expect(w.registry.getById(device.id)).toBe(device)
    expect(w.logger.warn).toHaveBeenCalledWith(
      'device not rebuilt from the config it derived while it was created',
      expect.objectContaining({ tags: { deviceId: device.id, addonId: 'provider-generic' } }),
    )
  })
})
