/**
 * Assistant placement tools (planning#1455): a device or an area placed by NAME, previewed in plain
 * words, an unknown name refused with the closest ones, creating only on the explicit `create`.
 * Real addon over a real records world, like area-actions.spec.
 */
import { DeviceRegistry } from '@dominevo/server/system'
import type {
  AddonContext,
  IDeviceManagerProvider,
  IEventBus,
  IScopedLogger,
  ProviderRegistration,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { DeviceManagerAddon } from '../device-manager.addon.js'
import { makeFakeTagsApi } from './fake-tags-api.js'
import type { FakeSettingsStore } from './settings-store-api.js'
import { makeSettingsStoreApi } from './settings-store-api.js'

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
    readAddonStore: async (): Promise<Record<string, unknown>> => ({
      ...addonStore,
    }),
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

async function setup(): Promise<{
  provider: IDeviceManagerProvider
  store: FakeSettingsStore
}> {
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

async function registerDevice(
  provider: IDeviceManagerProvider,
  stableId: string,
  parentDeviceId: number | null = null,
): Promise<number> {
  const { id } = await provider.allocateDeviceId({ addonId: 'rtsp', stableId })
  await provider.registerDevice({
    addonId: 'rtsp',
    stableId,
    id,
    type: 'camera',
    name: stableId,
    parentDeviceId,
    config: {},
  })
  return id
}

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.then(
    () => null,
    (err: unknown) => err,
  )
  if (!(error instanceof Error)) throw new Error('expected a refusal')
  return error.message
}

async function world() {
  const { provider, store } = await setup()
  const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
  const cucina = await provider.ensureArea({ name: 'Cucina', parentId: casa.id })
  const deviceId = await registerDevice(provider, 'cam-1')
  return { provider, store, casa, cucina, deviceId }
}

describe('placeDeviceInArea', () => {
  it('previews in plain words and places by folded name', async () => {
    const { provider, cucina, deviceId } = await world()
    const preview = await provider.previewPlaceDevice({ deviceId, area: ' cucina ' })
    expect(preview.deviceName).toBe('cam-1')
    expect(preview.from).toBeNull()
    expect(preview.to).toBe('Casa > Cucina')
    expect(preview.createsArea).toBe(false)
    expect(preview.summary).toContain('Casa > Cucina')
    const done = await provider.placeDeviceInArea({ deviceId, area: 'cucina' })
    expect(done).toEqual({ areaId: cucina.id, createdArea: false })
    const next = await provider.previewPlaceDevice({ deviceId, area: 'Casa' })
    expect(next.from).toBe('Casa > Cucina')
  })

  it('refuses an unknown area name and lists the closest existing names', async () => {
    const { provider, deviceId } = await world()
    const message = await refusal(provider.placeDeviceInArea({ deviceId, area: 'Cucna' }))
    expect(message).toContain('Cucina')
    expect(await refusal(provider.previewPlaceDevice({ deviceId, area: 'Cucna' }))).toContain(
      'Cucina',
    )
    expect((await provider.listAreas()).length).toBe(2)
  })

  it('makes an area only on the explicit create input, and the preview says so', async () => {
    const { provider, casa, deviceId } = await world()
    const input = { deviceId, area: 'Studio', create: { parent: 'Casa' } }
    const preview = await provider.previewPlaceDevice(input)
    expect(preview.createsArea).toBe(true)
    expect(preview.to).toBe('Casa > Studio')
    expect(preview.summary).toMatch(/create/i)
    const done = await provider.placeDeviceInArea(input)
    expect(done.createdArea).toBe(true)
    const studio = (await provider.listAreas()).find((a) => a.name === 'Studio')
    expect(studio?.parentId).toBe(casa.id)
  })

  it('refuses to create under a parent that does not exist, and an unknown device', async () => {
    const { provider, deviceId } = await world()
    expect(
      await refusal(
        provider.placeDeviceInArea({ deviceId, area: 'Studio', create: { parent: 'Cassa' } }),
      ),
    ).toContain('Casa')
    expect(await refusal(provider.placeDeviceInArea({ deviceId: 999, area: 'Casa' }))).toContain(
      '999',
    )
  })
})

describe('placeAreaUnder', () => {
  it('moves a room under a zone and previews the paths', async () => {
    const { provider, cucina } = await world()
    const garage = await provider.ensureArea({ name: 'Garage', parentId: null })
    const preview = await provider.previewPlaceArea({ area: 'Cucina', parent: 'Garage' })
    expect(preview.from).toBe('Casa > Cucina')
    expect(preview.to).toBe('Garage > Cucina')
    const moved = await provider.placeAreaUnder({ area: 'Cucina', parent: 'Garage' })
    expect(moved.id).toBe(cucina.id)
    expect(moved.parentId).toBe(garage.id)
  })

  it('refuses a cycle, and an unknown parent with the closest names', async () => {
    const { provider } = await world()
    await refusal(provider.placeAreaUnder({ area: 'Casa', parent: 'Cucina' }))
    expect((await provider.listAreas()).find((a) => a.name === 'Casa')?.parentId).toBeNull()
    expect(await refusal(provider.previewPlaceArea({ area: 'Cucina', parent: 'Cassa' }))).toContain(
      'Casa',
    )
  })
})
