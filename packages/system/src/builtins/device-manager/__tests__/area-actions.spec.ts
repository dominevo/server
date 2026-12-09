/**
 * Recursive areas (planning#961): the `areas` record kind, the cap methods over it, and the
 * `areaId` a device row carries. Runs the real addon over a real records world and a real
 * device-row collection, so the `areaId` column is the one `DEVICE_ROWS_COLUMNS` declares.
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
  type: string,
  parentDeviceId: number | null,
): Promise<number> {
  const { id } = await provider.allocateDeviceId({ addonId: 'rtsp', stableId })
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

/** The stored area id of a device — the column, as persisted. */
async function storedAreaId(store: FakeSettingsStore, deviceId: number): Promise<unknown> {
  return (await readDeviceRow(store, deviceId))['areaId']
}

async function expectRefusal(promise: Promise<unknown>, code: string): Promise<void> {
  const error: unknown = await promise.then(
    () => null,
    (err: unknown) => err,
  )
  expect(Reflect.get(error ?? {}, 'i18nCode')).toBe(code)
}

describe('areas: ensure and list', () => {
  it('round-trips a tree through parentId, and ensure of the same name+parent is idempotent', async () => {
    const { provider } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const piano = await provider.ensureArea({
      name: 'Piano terra',
      parentId: casa.id,
    })
    const again = await provider.ensureArea({
      name: ' piano TERRA ',
      parentId: casa.id,
    })
    expect(again.id).toBe(piano.id)
    const listed = await provider.listAreas()
    expect(listed.map((a) => [a.name, a.parentId])).toEqual([
      ['Casa', null],
      ['Piano terra', casa.id],
    ])
  })

  it('refuses an unknown parent, and a name used under another parent', async () => {
    const { provider } = await setup()
    await expectRefusal(
      provider.ensureArea({ name: 'X', parentId: 'area_nope' }),
      'system.area-not-found',
    )
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    await provider.ensureArea({ name: 'Cucina', parentId: casa.id })
    await expectRefusal(
      provider.ensureArea({ name: 'cucina', parentId: null }),
      'system.area-name-taken',
    )
  })
})

describe('areas: update', () => {
  it('refuses a parent that is a descendant (a cycle) even though a UI could offer it', async () => {
    const { provider } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const piano = await provider.ensureArea({
      name: 'Piano',
      parentId: casa.id,
    })
    const cucina = await provider.ensureArea({
      name: 'Cucina',
      parentId: piano.id,
    })
    await expectRefusal(
      provider.updateArea({ id: casa.id, patch: { parentId: cucina.id } }),
      'system.area-cycle',
    )
    await expectRefusal(
      provider.updateArea({ id: casa.id, patch: { parentId: casa.id } }),
      'system.area-cycle',
    )
    expect((await provider.listAreas()).find((a) => a.id === casa.id)?.parentId).toBeNull()
  })

  it('refuses a rename onto a name used under ANOTHER parent, differing only in case', async () => {
    const { provider } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    await provider.ensureArea({ name: 'Cucina', parentId: casa.id })
    const garage = await provider.ensureArea({
      name: 'Garage',
      parentId: null,
    })
    await expectRefusal(
      provider.updateArea({ id: garage.id, patch: { name: 'cucina' } }),
      'system.area-name-taken',
    )
    await expectRefusal(
      provider.updateArea({ id: 'area_nope', patch: { name: 'Z' } }),
      'system.area-not-found',
    )
  })

  it('moves an area under another parent and clears an optional field with null', async () => {
    const { provider } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const cucina = await provider.ensureArea({
      name: 'Cucina',
      parentId: null,
      description: 'where we cook',
    })
    const moved = await provider.updateArea({
      id: cucina.id,
      patch: { parentId: casa.id, description: null },
    })
    expect(moved.parentId).toBe(casa.id)
    expect(moved.description).toBeUndefined()
  })
})

describe('areas: assignment and delete', () => {
  it('deleting a middle area moves its child area and its devices to ITS parent', async () => {
    const { provider, store } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const piano = await provider.ensureArea({
      name: 'Piano',
      parentId: casa.id,
    })
    const cucina = await provider.ensureArea({
      name: 'Cucina',
      parentId: piano.id,
    })
    const lamp = await registerDevice(provider, 'lamp', DeviceType.Light, null)
    const camera = await registerDevice(provider, 'cam', DeviceType.Camera, null)
    await provider.setDeviceArea({ deviceId: lamp, areaId: piano.id })
    await provider.setDeviceArea({ deviceId: camera, areaId: cucina.id })

    const result = await provider.deleteArea({ id: piano.id })

    expect(result).toEqual({ movedAreas: 1, movedDevices: 1 })
    const areas = await provider.listAreas()
    expect(areas.find((a) => a.id === piano.id)).toBeUndefined()
    expect(areas.find((a) => a.id === cucina.id)?.parentId).toBe(casa.id)
    expect(await storedAreaId(store, lamp)).toBe(casa.id)
    expect(await storedAreaId(store, camera)).toBe(cucina.id)
  })

  it('deleting a root makes its children roots and its devices unassigned; a second delete is a no-op', async () => {
    const { provider, store } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const cucina = await provider.ensureArea({
      name: 'Cucina',
      parentId: casa.id,
    })
    const lamp = await registerDevice(provider, 'lamp', DeviceType.Light, null)
    await provider.setDeviceArea({ deviceId: lamp, areaId: casa.id })

    expect(await provider.deleteArea({ id: casa.id })).toEqual({
      movedAreas: 1,
      movedDevices: 1,
    })
    expect((await provider.listAreas()).find((a) => a.id === cucina.id)?.parentId).toBeNull()
    expect(await storedAreaId(store, lamp)).toBeNull()
    expect(await provider.deleteArea({ id: casa.id })).toEqual({
      movedAreas: 0,
      movedDevices: 0,
    })
  })

  it('setDeviceArea on a container cascades to its children; an unknown area is refused', async () => {
    const { provider, store } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const box = await registerDevice(provider, 'box', DeviceType.Container, null)
    const child = await registerDevice(provider, 'child', DeviceType.Light, box)

    await provider.setDeviceArea({ deviceId: box, areaId: casa.id })
    expect(await storedAreaId(store, box)).toBe(casa.id)
    expect(await storedAreaId(store, child)).toBe(casa.id)

    await expectRefusal(
      provider.setDeviceArea({ deviceId: box, areaId: 'area_nope' }),
      'system.area-not-found',
    )
    await provider.setDeviceArea({ deviceId: box, areaId: null })
    expect(await storedAreaId(store, child)).toBeNull()
  })

  it('setLocation with an area id (or an area name) sets the device areaId', async () => {
    const { provider, store } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const cucina = await provider.ensureArea({ name: 'Cucina', parentId: casa.id })
    const lamp = await registerDevice(provider, 'lamp', DeviceType.Light, null)

    await provider.setLocation({ deviceId: lamp, locationId: casa.id })
    expect(await storedAreaId(store, lamp)).toBe(casa.id)

    await provider.setLocation({ deviceId: lamp, location: 'cucina' })
    expect(await storedAreaId(store, lamp)).toBe(cucina.id)

    await provider.setLocation({ deviceId: lamp, locationId: null })
    expect(await storedAreaId(store, lamp)).toBeNull()
  })

  it('DeviceInfo carries areaId', async () => {
    const { provider } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const lamp = await registerDevice(provider, 'lamp', DeviceType.Light, null)
    await provider.setDeviceArea({ deviceId: lamp, areaId: casa.id })
    expect((await provider.getDevice({ deviceId: lamp }))?.areaId).toBe(casa.id)
  })
})

describe('areas: write ordering and renames', () => {
  it('a case-only rename of the same area succeeds', async () => {
    const { provider } = await setup()
    const cucina = await provider.ensureArea({ name: 'Cucina', parentId: null })
    const renamed = await provider.updateArea({ id: cucina.id, patch: { name: 'cucina' } })
    expect(renamed.id).toBe(cucina.id)
    expect(renamed.name).toBe('cucina')
  })

  it('two concurrent moves that would close a cycle: exactly one wins, the other is area-cycle', async () => {
    const { provider } = await setup()
    const a = await provider.ensureArea({ name: 'A', parentId: null })
    const b = await provider.ensureArea({ name: 'B', parentId: null })
    const outcomes = await Promise.allSettled([
      provider.updateArea({ id: a.id, patch: { parentId: b.id } }),
      provider.updateArea({ id: b.id, patch: { parentId: a.id } }),
    ])
    expect(outcomes.filter((o) => o.status === 'fulfilled')).toHaveLength(1)
    const rejected = outcomes.filter((o) => o.status === 'rejected')
    expect(rejected).toHaveLength(1)
    expect(Reflect.get(rejected[0]?.reason ?? {}, 'i18nCode')).toBe('system.area-cycle')
    const areas = await provider.listAreas()
    expect(areas.filter((x) => x.parentId === null)).toHaveLength(1)
  })

  it('a re-registration of an existing device keeps its areaId', async () => {
    const { provider, store } = await setup()
    const casa = await provider.ensureArea({ name: 'Casa', parentId: null })
    const lamp = await registerDevice(provider, 'lamp', DeviceType.Light, null)
    await provider.setDeviceArea({ deviceId: lamp, areaId: casa.id })
    await provider.registerDevice({
      addonId: 'rtsp',
      stableId: 'lamp',
      id: lamp,
      type: DeviceType.Light,
      name: 'lamp renamed by the provider',
      parentDeviceId: null,
      config: {},
    })
    expect(await storedAreaId(store, lamp)).toBe(casa.id)
  })
})
