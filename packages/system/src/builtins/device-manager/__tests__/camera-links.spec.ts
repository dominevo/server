/**
 * Assistant camera-link tools (planning#1455): link devices to ONE camera by explicit id, previewed
 * by name; a container, the camera itself and an unknown id are refused, nothing else is linked.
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
  type: string,
  parentDeviceId: number | null = null,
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

async function refusal(promise: Promise<unknown>): Promise<string> {
  const error: unknown = await promise.then(
    () => null,
    (err: unknown) => err,
  )
  if (!(error instanceof Error)) throw new Error('expected a refusal')
  return error.message
}

async function world() {
  const { provider } = await setup()
  const camera = await registerDevice(provider, 'cam-1', 'camera')
  const lamp = await registerDevice(provider, 'lamp', 'light')
  const siren = await registerDevice(provider, 'siren', 'switch')
  const box = await registerDevice(provider, 'box', 'container')
  const boxChild = await registerDevice(provider, 'box-child', 'sensor', box)
  return { provider, camera, lamp, siren, box, boxChild }
}

async function linkedIds(provider: IDeviceManagerProvider, deviceId: number) {
  return (await provider.getLinkedDevices({ deviceId })).devices.map((d) => d.deviceId).sort()
}

describe('linkDevices', () => {
  it('previews by name, links only the named ids, and removes on request', async () => {
    const { provider, camera, lamp, siren } = await world()
    const preview = await provider.previewLinkDevices({ cameraId: camera, add: [lamp], remove: [] })
    expect(preview.cameraName).toBe('cam-1')
    expect(preview.adds).toEqual([{ deviceId: lamp, name: 'lamp' }])
    expect(preview.summary).toContain('lamp')
    const done = await provider.linkDevices({ cameraId: camera, add: [lamp, siren], remove: [] })
    expect(done.linkedDeviceIds.sort()).toEqual([lamp, siren].sort())
    expect(await linkedIds(provider, camera)).toEqual([lamp, siren].sort())
    await provider.linkDevices({ cameraId: camera, add: [], remove: [siren] })
    expect(await linkedIds(provider, camera)).toEqual([lamp])
  })

  it('refuses a container and lists its linkable children, linking nothing', async () => {
    const { provider, camera, lamp, box, boxChild } = await world()
    const input = { cameraId: camera, add: [lamp, box], remove: [] }
    const message = await refusal(provider.linkDevices(input))
    expect(message).toContain('container')
    expect(message).toContain('box-child')
    expect(await refusal(provider.previewLinkDevices(input))).toContain('box-child')
    expect(await linkedIds(provider, camera)).toEqual([])
    await provider.linkDevices({ cameraId: camera, add: [boxChild], remove: [] })
    expect(await linkedIds(provider, camera)).toContain(boxChild)
  })

  it('refuses the camera itself, an unknown id and a host that is not a camera', async () => {
    const { provider, camera, lamp } = await world()
    expect(
      await refusal(provider.linkDevices({ cameraId: camera, add: [camera], remove: [] })),
    ).toContain('itself')
    expect(
      await refusal(provider.linkDevices({ cameraId: camera, add: [999], remove: [] })),
    ).toContain('999')
    expect(
      await refusal(provider.linkDevices({ cameraId: lamp, add: [camera], remove: [] })),
    ).toContain('camera')
  })
})
