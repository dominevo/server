/**
 * planning#1458: a Dreo container whose primary child is the fan becomes the fan device itself.
 * The specs drive the real classes: the declaration, the folded device with everything the fan
 * child offered, and the provider's REAL restore path with no cloud connected.
 */
import {
  type AccessoryChildSpec,
  type AddonContext,
  type ContainerFoldRecord,
  type DeviceConstructor,
  type DeviceContext,
  DeviceFeature,
  DeviceType,
  type FanControlStatus,
  type IDevice,
  type IDeviceRuntimeState,
  type SavedDevice,
} from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DreoProviderAddon } from '../addon.js'
import { settingsToDreoConfig } from '../config.js'
import { dreoContainerClass } from '../devices/dreo-container-class.js'
import { DreoContainerDevice } from '../devices/dreo-container-device.js'
import { DreoFoldedFanDevice } from '../devices/dreo-folded-fan-device.js'
import { dreoConnections } from '../dreo-gateway.js'
import { dreoFoldOf, isDreoContainerStableId, remainingAccessoryChildren } from '../dreo-fold.js'
import { DreoIntegrationManager } from '../dreo-integration-manager.js'
import { FakeBridge, fanDevice } from './fake-bridge.js'

const quiet = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: vi.fn(),
  withTags: vi.fn(),
}

const STABLE_ID = 'dreo:acct-1:dev-1'
const FAN_MODEL = 'DR-HAF003S'
const FOLD: ContainerFoldRecord = { type: DeviceType.Fan, primaryChildKey: 'fan', appliedAt: 1 }

type Registered = { readonly cap: { readonly name: string }; readonly provider: unknown }

interface BuiltContext {
  readonly ctx: DeviceContext
  readonly registrations: Registered[]
}

function contextFor(options: {
  readonly model: string
  readonly type: DeviceType
  readonly fold?: ContainerFoldRecord
}): BuiltContext {
  const registrations: Registered[] = []
  let runtime: IDeviceRuntimeState | null = null
  const ctx = {
    id: 9,
    stableId: STABLE_ID,
    parentDeviceId: null,
    deviceMeta: {
      type: options.type,
      name: 'Fan',
      location: null,
      disabled: false,
      addonId: 'provider-dreo',
      metadata: {},
      ...(options.fold !== undefined ? { fold: options.fold } : {}),
    },
    persistedConfig: {
      dreoDeviceId: 'dev-1',
      brokerId: 'acct-1',
      model: options.model,
      system: 'dreo',
      integrationId: 'acct-1',
    },
    initialRuntimeState: {},
    eventBus: { emit: vi.fn(), subscribe: vi.fn(() => () => {}), getRecent: vi.fn(() => []) },
    persistConfig: vi.fn(async () => {}),
    bindRuntimeState: (rs: IDeviceRuntimeState) => {
      runtime = rs
    },
    registerNativeCap: vi.fn((cap: { name: string; runtimeState?: unknown }, provider: unknown) => {
      registrations.push({ cap, provider })
      if (cap.runtimeState && runtime) {
        runtime.installCapSchema(
          cap.name,
          cap.runtimeState as Parameters<IDeviceRuntimeState['installCapSchema']>[1],
        )
      }
    }),
    unregisterNativeCap: vi.fn(),
    api: {
      deviceManager: {
        registerDevice: { mutate: vi.fn(async () => ({})) },
        setMetadata: { mutate: vi.fn(async () => {}) },
      },
    },
    logger: quiet,
  } as unknown as DeviceContext
  return { ctx, registrations }
}

async function connectedBridge(): Promise<FakeBridge> {
  const bridge = new FakeBridge()
  bridge.devices = [fanDevice('dev-1', { on: true, speed: 4, speedMin: 1, speedMax: 8 })]
  const manager = new DreoIntegrationManager({
    id: 'acct-1',
    name: 'Home',
    connection: settingsToDreoConfig({ email: 'u@example.com', password: 'p' }),
    logger: quiet as never,
    onConnected: () => undefined,
    onDisconnected: () => undefined,
    surfaceSink: dreoConnections,
    makeBridge: () => bridge,
    session: { register: () => undefined, failure: () => undefined, ok: async () => undefined },
  })
  await manager.start()
  return bridge
}

describe('the fold a Dreo container declares', () => {
  it('a fan model declares the fan as its primary child', () => {
    expect(dreoFoldOf(FAN_MODEL)).toEqual({ type: DeviceType.Fan, primaryChildKey: 'fan' })
  })

  it.each([
    ['a purifier', 'DR-HAP001'],
    ['a heater', 'DR-HSH001'],
    ['a humidifier', 'DR-HHM001'],
    ['an unsupported model', 'DR-HAC001'],
    ['an unknown model', 'XYZ'],
  ])('%s stays a container', (_name, model) => {
    expect(dreoFoldOf(model)).toBeNull()
  })

  it('a container declares it from the persisted model, with no cloud connection at all', () => {
    const { ctx } = contextFor({ model: FAN_MODEL, type: DeviceType.Container })
    const container = new DreoContainerDevice(ctx)
    expect(container.getContainerFold()).toEqual({ type: DeviceType.Fan, primaryChildKey: 'fan' })
  })

  it('a container of another family declares none', () => {
    const { ctx } = contextFor({ model: 'DR-HHM001', type: DeviceType.Container })
    expect(new DreoContainerDevice(ctx).getContainerFold()).toBeNull()
  })
})

describe('the stable-id shape names a container', () => {
  it('recognises the container and not its accessory child', () => {
    expect(isDreoContainerStableId(STABLE_ID)).toBe(true)
    for (const kind of ['fan', 'purifier', 'heater', 'humidifier']) {
      expect(isDreoContainerStableId(`${STABLE_ID}-${kind}`)).toBe(false)
    }
    expect(isDreoContainerStableId('dreo:acct-1')).toBe(false)
  })
})

describe('the folded device is the fan on the container row', () => {
  afterEach(() => {
    dreoConnections.clear?.()
  })

  it('is built as the folded fan from the stored fold, even while the row still says container', () => {
    const { ctx } = contextFor({ model: FAN_MODEL, type: DeviceType.Container, fold: FOLD })
    const device = new dreoContainerClass(ctx)
    expect(device).toBeInstanceOf(DreoFoldedFanDevice)
    expect(device.type).toBe(DeviceType.Fan)
  })

  it('keeps the container when no fold was applied', () => {
    const { ctx } = contextFor({ model: FAN_MODEL, type: DeviceType.Container })
    expect(new dreoContainerClass(ctx)).toBeInstanceOf(DreoContainerDevice)
  })

  it('carries every cap the fan child registered, plus the re-sync binding', () => {
    const { ctx, registrations } = contextFor({
      model: FAN_MODEL,
      type: DeviceType.Fan,
      fold: FOLD,
    })
    const device = new DreoFoldedFanDevice(ctx)
    expect(device.features).toEqual(
      expect.arrayContaining([
        DeviceFeature.FanSpeed,
        DeviceFeature.FanPreset,
        DeviceFeature.FanOscillating,
        DeviceFeature.Resyncable,
      ]),
    )
    return device.onActivate().then(() => {
      const names = registrations.map((r) => r.cap.name)
      expect(names).toEqual(expect.arrayContaining(['switch', 'fan-control', 'temperature-sensor']))
      expect(names).toContain('resync')
    })
  })

  it('serves status and commands from the live handle', async () => {
    const bridge = await connectedBridge()
    const { ctx, registrations } = contextFor({
      model: FAN_MODEL,
      type: DeviceType.Fan,
      fold: FOLD,
    })
    const device = new DreoFoldedFanDevice(ctx)
    await device.onActivate()
    const fan = device.runtimeState.getCapState<FanControlStatus>('fan-control')
    expect(fan?.speed).toBe(50)
    expect(device.online).toBe(true)
    const power = registrations.find((r) => r.cap.name === 'switch')?.provider as {
      setState: (i: { deviceId: number; on: boolean }) => Promise<void>
    }
    await power.setState({ deviceId: 9, on: false })
    expect(bridge.commands.map((c) => c.command)).toEqual([{ command: 'power', value: false }])
  })

  it('is built with no cloud answer: no handle, offline, every cap still there', async () => {
    const { ctx, registrations } = contextFor({
      model: FAN_MODEL,
      type: DeviceType.Fan,
      fold: FOLD,
    })
    const device = new DreoFoldedFanDevice(ctx)
    await device.onActivate()
    expect(device.online).toBe(false)
    expect(registrations.map((r) => r.cap.name)).toEqual(
      expect.arrayContaining(['switch', 'fan-control', 'resync']),
    )
  })

  it('freezes the stored fold and builds no child for the absorbed fan', () => {
    const { ctx } = contextFor({ model: FAN_MODEL, type: DeviceType.Fan, fold: FOLD })
    const device = new DreoFoldedFanDevice(ctx)
    expect(device.getContainerFold()).toEqual({ type: DeviceType.Fan, primaryChildKey: 'fan' })
    expect(device.getAccessoryChildren()).toEqual([])
  })
})

describe('what is not the primary child stays a child', () => {
  const spec = (suffix: string): AccessoryChildSpec => ({
    stableIdSuffix: suffix,
    meta: { type: DeviceType.Sensor, name: suffix },
    config: {},
    factory: (): IDevice => {
      throw new Error('not built')
    },
  })

  it('drops only the absorbed key', () => {
    const rest = remainingAccessoryChildren([spec('fan'), spec('light'), spec('sensor')], 'fan')
    expect(rest.map((s) => s.stableIdSuffix)).toEqual(['light', 'sensor'])
  })
})

interface Created {
  readonly stableId: string
  readonly Class: DeviceConstructor<IDevice>
}

class RestoreProbe extends DreoProviderAddon {
  readonly created: Created[] = []
  private readonly fakeCtx: AddonContext

  constructor() {
    super()
    const created = this.created
    const logger = {
      debug: () => undefined,
      info: () => undefined,
      warn: () => undefined,
      error: () => undefined,
      child: () => logger,
      withTags: () => logger,
    }
    // The restore touches `kernel.devices` and the logger only; widened at this one boundary.
    this.fakeCtx = {
      id: 'provider-dreo',
      logger,
      kernel: {
        devices: {
          getAll: async () => [],
          create: async (stableId: string, Class: DeviceConstructor<IDevice>) => {
            created.push({ stableId, Class })
            return { id: 1, stableId }
          },
        },
      },
    } as unknown as AddonContext
  }

  override get ctx(): AddonContext {
    return this.fakeCtx
  }

  restore(rows: readonly SavedDevice[]): Promise<unknown> {
    return this.onRestoreDevices(rows)
  }
}

function row(
  overrides: Partial<SavedDevice> & Pick<SavedDevice, 'stableId' | 'type'>,
): SavedDevice {
  return {
    id: 100,
    name: 'row',
    location: null,
    disabled: false,
    parentDeviceId: null,
    config: { dreoDeviceId: 'dev-1', brokerId: 'acct-1', model: FAN_MODEL, system: 'dreo' },
    ...overrides,
  }
}

describe('Dreo restore: a folded container is rebuilt before any cloud answer', () => {
  it('a fan-typed row of the container shape is rebuilt as the folded fan', async () => {
    const addon = new RestoreProbe()
    await addon.restore([row({ stableId: STABLE_ID, type: DeviceType.Fan })])
    expect(addon.created).toEqual([{ stableId: STABLE_ID, Class: DreoFoldedFanDevice }])
  })

  it('a container that is still a container', async () => {
    const addon = new RestoreProbe()
    await addon.restore([row({ stableId: STABLE_ID, type: DeviceType.Container })])
    expect(addon.created).toEqual([{ stableId: STABLE_ID, Class: dreoContainerClass }])
  })

  it('an accessory child is left to its container', async () => {
    const addon = new RestoreProbe()
    await addon.restore([
      row({ id: 100, stableId: STABLE_ID, type: DeviceType.Container }),
      row({ id: 101, stableId: `${STABLE_ID}-fan`, type: DeviceType.Fan, parentDeviceId: 100 }),
    ])
    expect(addon.created.map((entry) => entry.stableId)).toEqual([STABLE_ID])
  })
})

/**
 * A meta read that did not answer (a starved hub at boot) builds the device with the kernel's
 * placeholder meta: type generic, no fold. The class must come from the ROW then, or the build
 * would write a different type or class to it for good.
 */
describe('Dreo restore: a meta read that failed never changes the row', () => {
  const unreadable = (): DeviceContext =>
    contextFor({ model: FAN_MODEL, type: DeviceType.Generic }).ctx

  it('a folded row (fan type) is still built as the folded fan', async () => {
    const addon = new RestoreProbe()
    await addon.restore([row({ stableId: STABLE_ID, type: DeviceType.Fan })])
    const first = addon.created[0]
    if (first === undefined) throw new Error('the restore created nothing')
    const device = new first.Class(unreadable())
    expect(device).toBeInstanceOf(DreoFoldedFanDevice)
    expect(device.type).toBe(DeviceType.Fan)
  })

  it('a container row is still built as the container', async () => {
    const addon = new RestoreProbe()
    await addon.restore([row({ stableId: STABLE_ID, type: DeviceType.Container })])
    const first = addon.created[0]
    if (first === undefined) throw new Error('the restore created nothing')
    const device = new first.Class(unreadable())
    expect(device).toBeInstanceOf(DreoContainerDevice)
    expect(device.type).toBe(DeviceType.Container)
  })

  it('the folded fan keeps its declaration and its remaining children without the stored fold', () => {
    const device = new DreoFoldedFanDevice(unreadable())
    expect(device.getContainerFold()).toEqual({ type: DeviceType.Fan, primaryChildKey: 'fan' })
    expect(device.getAccessoryChildren()).toEqual([])
  })
})

/** A crash between stamping the fold and removing the absorbed child leaves both rows at the next boot. */
describe('Dreo restore: the fold is stamped but the child row still exists', () => {
  it('a container row with the stored fold is rebuilt as the folded fan, the child row is not restored', async () => {
    const addon = new RestoreProbe()
    await addon.restore([
      row({ id: 100, stableId: STABLE_ID, type: DeviceType.Container }),
      row({ id: 101, stableId: `${STABLE_ID}-fan`, type: DeviceType.Fan, parentDeviceId: 100 }),
    ])
    expect(addon.created.map((entry) => entry.stableId)).toEqual([STABLE_ID])
    const first = addon.created[0]
    if (first === undefined) throw new Error('the restore created nothing')
    const { ctx } = contextFor({ model: FAN_MODEL, type: DeviceType.Container, fold: FOLD })
    expect(new first.Class(ctx)).toBeInstanceOf(DreoFoldedFanDevice)
  })

  it('a row already of the fan type with its child still there restores the folded fan alone', async () => {
    const addon = new RestoreProbe()
    await addon.restore([
      row({ id: 100, stableId: STABLE_ID, type: DeviceType.Fan }),
      row({ id: 101, stableId: `${STABLE_ID}-fan`, type: DeviceType.Fan, parentDeviceId: 100 }),
    ])
    expect(addon.created).toEqual([{ stableId: STABLE_ID, Class: DreoFoldedFanDevice }])
  })
})
