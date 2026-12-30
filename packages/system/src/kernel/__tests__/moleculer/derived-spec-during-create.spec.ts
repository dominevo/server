/**
 * A device that re-derives its config while it is still being created (its `onActivate` runs inside the
 * register) is rebuilt from it as soon as the creation ends, not at the next restart (planning#1462).
 */
import {
  type AccessoryChildSpec,
  type AddonApi,
  type DeviceConstructor,
  type DeviceContext,
  DeviceType,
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
  const flags = { failRebuildLoad: false, failRegisterOf: '' }
  /** Runs while the runtime state of a rebuild is loading. */
  const during: { load: (id: number) => Promise<void> } = { load: async () => {} }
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
    if (method === 'registerDevice' && field('name') === flags.failRegisterOf) {
      throw new Error('hub refused')
    }
    return method === 'getChildren' ? [] : undefined
  }
  const api = {
    deviceManager: new Proxy(
      {},
      {
        get: (_t, method) => {
          if (typeof method !== 'string') return undefined
          const fn = vi.fn(async (input: unknown) => {
            const said = answer(method, input)
            const id = Number(Reflect.get(Object(input), 'deviceId'))
            if (method === 'loadRuntimeState' && (loads.get(id) ?? 0) > 1) await during.load(id)
            return said
          })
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
  return { devices, registry, rows, flags, during, logger }
}

/** The parts a device finds when it activates, from the ones it was built with. */
type Derive = (built: unknown) => string | Promise<string>

/** A device that finds out what it is made of when it activates, like a board that was just read. */
function deviceOf(
  w: ReturnType<typeof world>,
  ctx: DeviceContext,
  children: readonly AccessoryChildSpec[] = [],
  derive: Derive = () => 'one relay',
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
      await w.devices.applyDerivedSpec(ctx.id, {
        config: { parts: await derive(ctx.persistedConfig?.['parts']) },
      })
    },
  }
  // Documented type boundary: a structural device double.
  return device as unknown as IDevice
}

function classOf(
  w: ReturnType<typeof world>,
  children: readonly AccessoryChildSpec[] = [],
  derive?: Derive,
) {
  function Device(ctx: DeviceContext): IDevice {
    return deviceOf(w, ctx, children, derive)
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

/** What the warning about a config that never settles carried, each time it was logged. */
const neverSettles = (w: ReturnType<typeof world>): readonly unknown[] =>
  vi
    .mocked(w.logger.warn)
    .mock.calls.filter(([message]) => message.includes('derives another config every time'))
    .map(([, extras]) => extras)

describe('a creation that rebuilds', () => {
  it('is not ended by a second one of the same id, which is refused', async () => {
    const w = world()
    let activated = (): void => {}
    const activating = new Promise<void>((resolve) => {
      activated = resolve
    })
    let read = (_parts: string): void => {}
    const parts = new Promise<string>((resolve) => {
      read = resolve
    })
    const first = w.devices.create(
      'board-1',
      classOf(w, [], () => {
        activated()
        return parts
      }),
      {},
    )
    await activating
    await expect(w.devices.create('board-1', classOf(w), {})).rejects.toThrow(/already registered/)
    read('one relay')
    const device = await first
    expect(device.name).toBe('one relay')
    expect(w.registry.getById(device.id)).toBe(device)
  })

  it('answers the live device when the rebuilt one derives again', async () => {
    const w = world()
    const device = await w.devices.create(
      'board-1',
      classOf(w, [], (built) => (built === undefined ? 'one relay' : 'two relays')),
      {},
    )
    expect(device.name).toBe('two relays')
    expect(w.registry.getById(device.id)).toBe(device)
    expect(neverSettles(w)).toEqual([])
  })

  it('ends with one warning when the config never settles', async () => {
    const w = world()
    let builds = 0
    const device = await w.devices.create(
      'board-1',
      classOf(w, [], () => {
        builds += 1
        // Past any sane bound the spec itself stops, so a loop fails instead of hanging.
        return builds > 20 ? 'settled' : `read ${builds}`
      }),
      {},
    )
    expect(builds).toBe(4)
    expect(w.registry.getById(device.id)).toBe(device)
    expect(neverSettles(w)).toEqual([
      expect.objectContaining({ tags: { deviceId: device.id, addonId: 'provider-generic' } }),
    ])
  })

  it('does not bring back a device removed while the rebuild was loading', async () => {
    const w = world()
    w.during.load = (id) => w.devices.remove(id)
    const device = await w.devices.create('board-1', classOf(w), {})
    expect(w.registry.getById(device.id)).toBeNull()
    expect(w.logger.info).toHaveBeenCalledWith(
      'device not rebuilt from its new config here: this instance was taken down meanwhile (removed, or being built again)',
      { tags: { deviceId: device.id, addonId: 'provider-generic' } },
    )
  })

  it('names the cause when the rebuilt device cannot be registered', async () => {
    const w = world()
    w.flags.failRegisterOf = 'one relay'
    await expect(w.devices.create('board-1', classOf(w), {})).rejects.toThrow('hub refused')
    expect(w.logger.error).toHaveBeenCalledWith(
      expect.stringContaining('could not be registered again'),
      { tags: { deviceId: 500, addonId: 'provider-generic' }, meta: { error: 'hub refused' } },
    )
    // The next attempt of whoever created it is not in the way of anything left behind.
    w.flags.failRegisterOf = ''
    const device = await w.devices.create('board-1', classOf(w), {})
    expect(w.registry.getById(device.id)).toBe(device)
  })
})

describe('a config derived by a device that is already created', () => {
  it.each([
    'remove',
    'decommission',
  ] as const)('does not bring the device back after a %s while the rebuild was loading', async (how) => {
    const w = world()
    const device = await w.devices.create('board-1', classOf(w), { parts: 'one relay' })
    w.during.load = (id) => w.devices[how](id)
    // The first load of a rebuild after a creation that needed none.
    await w.devices.applyDerivedSpec(device.id, { config: { parts: 'two relays' } })
    expect(w.registry.getById(device.id)).toBeNull()
  })

  it('is stored, and said, when the device has no way to be rebuilt', async () => {
    const w = world()
    await w.devices.applyDerivedSpec(77, { config: { parts: 'one relay' } })
    expect(w.rows.get(77)).toEqual({ parts: 'one relay' })
    expect(w.logger.info).toHaveBeenCalledWith(
      'derived config stored; the device takes it at its next start',
      { tags: { deviceId: 77, addonId: 'provider-generic' } },
    )
  })
})
