/**
 * `listAll` stamps every row with the parent it is LISTED under (`groupParentId`,
 * planning#1361): the one place the nesting rule runs, so the admin Devices table and the
 * Watch never decide it themselves. Harness mirrors `device-ghost-rows.spec.ts`.
 */
import type {
  AddonContext,
  IDeviceManagerProvider,
  IEventBus,
  IScopedLogger,
  ProviderRegistration,
  SystemEvent,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { DeviceRegistry } from '../../../kernel/device-registry.js'
import { DeviceManagerAddon } from '../device-manager.addon.js'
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
  const addonStore: Record<string, unknown> = {}
  const deviceStores: Record<number, Record<string, unknown>> = {}
  const runtimeStores: Record<number, Record<string, unknown>> = {}
  const readDeviceStore = vi.fn(async (id: number) => ({
    ...deviceStores[id],
  }))
  return {
    readAddonStore: vi.fn(async () => ({ ...addonStore })),
    writeAddonStore: vi.fn(async (patch: Record<string, unknown>) => {
      Object.assign(addonStore, patch)
    }),
    readDeviceStore,
    readDeviceStoreBatch: vi.fn(
      async (ids: readonly number[]) =>
        new Map(await Promise.all(ids.map(async (id) => [id, await readDeviceStore(id)] as const))),
    ),
    listDeviceStoreIds: vi.fn(async () => Object.keys(deviceStores).map(Number)),
    writeDeviceStore: vi.fn(async (id: number, data: Record<string, unknown>) => {
      deviceStores[id] = { ...data }
    }),
    clearDeviceStore: vi.fn(async (id: number) => {
      delete deviceStores[id]
    }),
    readDeviceRuntimeState: vi.fn(async (id: number) => ({
      ...runtimeStores[id],
    })),
    writeDeviceRuntimeState: vi.fn(async (id: number, data: Record<string, unknown>) => {
      runtimeStores[id] = { ...data }
    }),
    clearDeviceRuntimeState: vi.fn(async (id: number) => {
      delete runtimeStores[id]
    }),
  }
}

interface Harness {
  readonly provider: IDeviceManagerProvider
  readonly registry: DeviceRegistry
  readonly logger: IScopedLogger
  readonly events: SystemEvent[]
  /** Runs synchronously inside every `emit`, before the emitter continues. */
  onEmit: ((event: SystemEvent) => void) | null
}

async function setup(): Promise<Harness> {
  const addon = new DeviceManagerAddon()
  const settings = makeSettings()
  const events: SystemEvent[] = []
  const hooks: { onEmit: ((event: SystemEvent) => void) | null } = {
    onEmit: null,
  }
  const bus: IEventBus = {
    emit: (event: SystemEvent) => {
      events.push(event)
      hooks.onEmit?.(event)
    },
    subscribe: () => () => {},
    getRecent: () => [],
    // Fake → interface: the bus has typed `emit`/`subscribe` overloads a plain
    // object literal cannot state. Same boundary the sibling specs use.
  } as unknown as IEventBus
  const registry = new DeviceRegistry()
  const logger = makeLogger()
  const { api: settingsStoreApi } = await makeSettingsStoreApi()

  const records = await makeRecordsAccessForOwner('device-manager')
  const ctx = {
    api: { settingsStore: settingsStoreApi },
    id: 'device-manager',
    logger,
    eventBus: bus,
    addonConfig: {},
    dataDir: '/tmp',
    settings,
    records,
    kernel: { deviceRegistry: registry },
  }
  const initResult = await addon.initialize(ctx as unknown as AddonContext)
  let providers: readonly ProviderRegistration[] | undefined
  if (Array.isArray(initResult)) providers = initResult
  else if (initResult) providers = initResult.providers
  const first = providers?.[0]
  if (!first) throw new Error('no provider registrations')
  const provider = first.provider
  if (!('removeDevice' in provider)) throw new Error('not the device-manager provider')
  return Object.assign(hooks, {
    provider: provider as IDeviceManagerProvider,
    registry,
    logger,
    events,
  })
}

const ADDON = 'provider-unifi'

interface Seed {
  readonly stableId: string
  readonly type: string
  readonly parentDeviceId?: number
  readonly role?: string
  readonly hidden?: boolean
}

async function seed(h: Harness, s: Seed): Promise<number> {
  const { id } = await h.provider.allocateDeviceId({
    addonId: ADDON,
    stableId: s.stableId,
  })
  await h.provider.persistConfig({ deviceId: id, data: { host: '192.0.2.1' } })
  await h.provider.registerDevice({
    addonId: ADDON,
    stableId: s.stableId,
    id,
    type: s.type,
    name: s.stableId,
    parentDeviceId: s.parentDeviceId ?? null,
    ...(s.role !== undefined ? { role: s.role } : {}),
    features: [],
    config: {},
  })
  if (s.hidden === true) {
    await h.provider.setDisplay({ deviceId: id, display: { hidden: true } })
  }
  return id
}

describe('listAll — groupParentId', () => {
  it('names the parent a row nests under, or null for a top-level row', async () => {
    const h = await setup()
    const host = await seed(h, { stableId: 'switch', type: 'workload' })
    const port = await seed(h, {
      stableId: 'port2',
      type: 'switch',
      parentDeviceId: host,
      role: 'poe-port',
    })
    const nvr = await seed(h, { stableId: 'nvr', type: 'nvr' })
    const channel = await seed(h, {
      stableId: 'ch1',
      type: 'camera',
      parentDeviceId: nvr,
    })
    const nvrAccessory = await seed(h, {
      stableId: 'ch-siren',
      type: 'siren',
      parentDeviceId: nvr,
      role: 'siren',
    })
    const hiddenParent = await seed(h, {
      stableId: 'hid',
      type: 'container',
      hidden: true,
    })
    const underHidden = await seed(h, {
      stableId: 'hid-child',
      type: 'switch',
      parentDeviceId: hiddenParent,
    })
    const cam = await seed(h, { stableId: 'cam', type: 'camera' })
    const camLight = await seed(h, {
      stableId: 'cam-light',
      type: 'light',
      parentDeviceId: cam,
      role: 'floodlight',
    })
    const orphan = await seed(h, {
      stableId: 'orphan',
      type: 'switch',
      parentDeviceId: 987654,
    })

    const rows = await h.provider.listAll({ projection: 'slim' })
    const groupOf = (id: number) => rows.find((r) => r.id === id)?.groupParentId
    expect(groupOf(host)).toBeNull()
    expect(groupOf(port)).toBe(host)
    expect(groupOf(nvr)).toBeNull()
    expect(groupOf(channel)).toBeNull()
    expect(groupOf(nvrAccessory)).toBe(nvr)
    expect(groupOf(underHidden)).toBe(hiddenParent)
    expect(groupOf(camLight)).toBe(cam)
    expect(groupOf(orphan)).toBeNull()
  })

  it('answers the same for a filtered read whose answer leaves the parent out', async () => {
    const h = await setup()
    const host = await seed(h, { stableId: 'switch', type: 'workload' })
    const port = await seed(h, {
      stableId: 'port2',
      type: 'switch',
      parentDeviceId: host,
      role: 'poe-port',
    })
    const rows = await h.provider.listAll({
      projection: 'slim',
      deviceIds: [port],
    })
    expect(rows.map((r) => [r.id, r.groupParentId])).toEqual([[port, host]])
  })
})
