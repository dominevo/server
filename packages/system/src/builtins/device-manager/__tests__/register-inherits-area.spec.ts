/**
 * A device registered AFTER the areas migration must not end up with no area when its container
 * has one (planning#961): registration inherits the nearest located CONTAINER ancestor's `areaId`
 * on the row's own column, fill-null-only, exactly as it did for the room. Real addon, real
 * records world, real device-row collection.
 */
import { DeviceRegistry } from '@dominevo/server/system'
import type {
  AddonContext,
  IDeviceManagerProvider,
  IEventBus,
  IScopedLogger,
  ProviderRegistration,
} from '@dominevo/types'
import { DeviceType } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { DeviceManagerAddon } from '../device-manager.addon.js'
import { makeFakeTagsApi } from './fake-tags-api.js'
import type { FakeSettingsStore } from './settings-store-api.js'
import { makeSettingsStoreApi, readDeviceRow } from './settings-store-api.js'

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

function makeSettings() {
  let addonStore: Record<string, unknown> = {}
  const deviceStores: Record<number, Record<string, unknown>> = {}
  return {
    readAddonStore: async (): Promise<Record<string, unknown>> => ({ ...addonStore }),
    writeAddonStore: async (patch: Record<string, unknown>): Promise<void> => {
      addonStore = { ...addonStore, ...patch }
    },
    readDeviceStore: async (id: number): Promise<Record<string, unknown>> => ({
      ...deviceStores[id],
    }),
    readDeviceStoreBatch: async (
      ids: readonly number[],
    ): Promise<Map<number, Record<string, unknown>>> =>
      new Map(ids.map((id) => [id, { ...deviceStores[id] }])),
    listDeviceStoreIds: async (): Promise<number[]> => Object.keys(deviceStores).map(Number),
    writeDeviceStore: async (id: number, data: Record<string, unknown>): Promise<void> => {
      deviceStores[id] = { ...data }
    },
    clearDeviceStore: async (id: number): Promise<void> => {
      delete deviceStores[id]
    },
    readDeviceRuntimeState: async (): Promise<Record<string, unknown>> => ({}),
    writeDeviceRuntimeState: async (): Promise<void> => {},
    clearDeviceRuntimeState: async (): Promise<void> => {},
  }
}

async function setup(): Promise<{ provider: IDeviceManagerProvider; store: FakeSettingsStore }> {
  const addon = new DeviceManagerAddon()
  const store = await makeSettingsStoreApi()
  const bus: IEventBus = {
    emit: vi.fn(),
    subscribe: () => () => {},
    getRecent: () => [],
  } as unknown as IEventBus
  const ctx = {
    api: { settingsStore: store.api, tags: makeFakeTagsApi() },
    id: 'device-manager',
    logger: makeLogger(),
    eventBus: bus,
    addonConfig: {},
    dataDir: '/tmp',
    settings: makeSettings(),
    records: await makeRecordsAccessForOwner('device-manager'),
    kernel: { deviceRegistry: new DeviceRegistry() },
  }
  const initResult = await addon.initialize(ctx as unknown as AddonContext)
  const providers: readonly ProviderRegistration[] | undefined = Array.isArray(initResult)
    ? initResult
    : initResult?.providers
  const first = providers?.[0]
  if (!first) throw new Error('DeviceManagerAddon did not return provider registrations')
  return { provider: first.provider as IDeviceManagerProvider, store }
}

async function register(
  provider: IDeviceManagerProvider,
  stableId: string,
  type: string,
  parentDeviceId: number | null,
  preAllocated?: number,
): Promise<number> {
  const id = preAllocated ?? (await provider.allocateDeviceId({ addonId: 'rtsp', stableId })).id
  await provider.registerDevice({
    addonId: 'rtsp',
    stableId,
    id,
    type,
    name: stableId,
    parentDeviceId,
    config: {},
  })
  return id
}

async function areaOf(store: FakeSettingsStore, deviceId: number): Promise<unknown> {
  return (await readDeviceRow(store, deviceId))['areaId'] ?? null
}

describe('registerDevice inherits the container area (planning#961)', () => {
  it('a child adopted AFTER its container got an area carries that area on its own row', async () => {
    const { provider, store } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const box = await register(provider, 'box', DeviceType.Container, null)
    await provider.setDeviceArea({ deviceId: box, areaId: casa.id })

    const lock = await register(provider, 'lock', DeviceType.Lock, box)

    expect(await areaOf(store, lock)).toBe(casa.id)
  })

  it('a child adopted under a located CAMERA does not inherit: its camera links it structurally', async () => {
    const { provider, store } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const camera = await register(provider, 'cam', DeviceType.Camera, null)
    await provider.setDeviceArea({ deviceId: camera, areaId: casa.id })

    const siren = await register(provider, 'siren', DeviceType.Siren, camera)

    expect(await areaOf(store, siren)).toBeNull()
  })

  it('a row that already has its own area keeps it when re-parented under a located container', async () => {
    const { provider, store } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const cucina = await provider.ensureArea({ name: 'Cucina', parentId: null })
    const box = await register(provider, 'box', DeviceType.Container, null)
    await provider.setDeviceArea({ deviceId: box, areaId: casa.id })
    const sensor = await register(provider, 'sensor', DeviceType.Sensor, null)
    await provider.setDeviceArea({ deviceId: sensor, areaId: cucina.id })

    await register(provider, 'sensor', DeviceType.Sensor, box, sensor)

    expect(await areaOf(store, sensor)).toBe(cucina.id)
  })

  it('out-of-order adoption: a middle container registered after its leaf pulls the area down to it', async () => {
    const { provider, store } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const grand = await register(provider, 'grand', DeviceType.Container, null)
    await provider.setDeviceArea({ deviceId: grand, areaId: casa.id })
    const middle = (await provider.allocateDeviceId({ addonId: 'rtsp', stableId: 'middle' })).id
    const leaf = await register(provider, 'leaf', DeviceType.Sensor, middle)
    expect(await areaOf(store, leaf)).toBeNull()

    await register(provider, 'middle', DeviceType.Container, grand, middle)

    expect(await areaOf(store, middle)).toBe(casa.id)
    expect(await areaOf(store, leaf)).toBe(casa.id)
  })
})
