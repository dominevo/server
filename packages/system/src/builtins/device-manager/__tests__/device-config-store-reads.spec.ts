/**
 * The device configs a READ projection needs, answered from the owner's copy
 * (`device-config-memo.ts`), through the real addon, the real door view and the
 * real SQLite backend, with the counter on the door between them.
 *
 * `readDeviceStoreBatch` reads device-manager's whole per-device scope whatever
 * the ids asked for, so `getChildren` for one parent moved every device's
 * config. Asked per parent that was 545 door calls and 88 808 rows a minute on
 * the live hub (settings door census, 2026-11-30). What is pinned here is the
 * number of door reads of `addon-device-settings`, and that a write through
 * the provider is what the next read answers.
 */

import type {
  AddonContext,
  IDeviceManagerProvider,
  IEventBus,
  IScopedLogger,
  ISettingsStoreProvider,
  ProviderRegistration,
} from '@dominevo/types'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import type { AddonSettingsView } from '../../../kernel/config-manager.js'
import { DeviceRegistry } from '../../../kernel/device-registry.js'
import { createDoorSettingsView } from '../../../kernel/settings-door-view.js'
import { createDataStoreDispatch } from '../../storage-orchestrator/data-store-dispatch.js'
import { DEVICE_CONFIG_REVALIDATE_MS } from '../device-config-memo.js'
import { DeviceManagerAddon } from '../device-manager.addon.js'
import type { FakeSettingsStore } from './settings-store-api.js'
import {
  makeSettingsStoreApi,
  ageOwnerFleetCopy,
  seedDeviceRow as seedRowBehindOwner,
} from './settings-store-api.js'

/** Seed a row behind the owner, then age its copy of the fleet so the next listing sees the row. */
async function seedDeviceRow(
  store: FakeSettingsStore,
  row: Parameters<typeof seedRowBehindOwner>[1],
): Promise<void> {
  await seedRowBehindOwner(store, row)
  ageOwnerFleetCopy()
}

const DEVICE_SETTINGS = 'addon-device-settings'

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

/** Door calls since the last reset, split by collection. */
interface DoorCensus {
  readonly total: number
  readonly byCollection: Readonly<Record<string, number>>
}

interface CountingDoor {
  readonly door: ISettingsStoreProvider
  readonly census: () => DoorCensus
  readonly reset: () => void
}

/**
 * Wrap a door so EVERY call through it is counted, whatever the method is
 * named.
 *
 * A per-method wrapper counts the methods it was told about; the defect this
 * file pins is a read arriving somewhere nobody thought to instrument. The
 * `Proxy` has no list.
 */
function countingDoor(inner: ISettingsStoreProvider): CountingDoor {
  let total = 0
  let byCollection: Record<string, number> = {}
  const door = new Proxy(inner, {
    get(target, prop, receiver) {
      const member: unknown = Reflect.get(target, prop, receiver)
      if (typeof member !== 'function') return member
      return (input: unknown): unknown => {
        total += 1
        const collection: unknown =
          typeof input === 'object' && input !== null ? Reflect.get(input, 'collection') : undefined
        if (typeof collection === 'string') {
          byCollection[collection] = (byCollection[collection] ?? 0) + 1
        }
        return Reflect.apply(member, target, [input])
      }
    },
  })
  return {
    door,
    census: () => ({ total, byCollection: { ...byCollection } }),
    reset: () => {
      total = 0
      byCollection = {}
    },
  }
}

interface Harness {
  readonly provider: IDeviceManagerProvider
  readonly store: FakeSettingsStore
  readonly settings: AddonSettingsView
  readonly registry: DeviceRegistry
  readonly census: () => DoorCensus
  readonly reset: () => void
}

async function setup(): Promise<Harness> {
  const addon = new DeviceManagerAddon()
  const store = await makeSettingsStoreApi()
  const counting = countingDoor(createDataStoreDispatch(() => [store.backend]))
  const settings = createDoorSettingsView('device-manager', counting.door, {
    getSection: async () => ({}),
    setSection: () => undefined,
  })
  const bus: IEventBus = {
    emit: vi.fn(),
    subscribe: () => () => {},
    getRecent: () => [],
  } as unknown as IEventBus
  const registry = new DeviceRegistry()
  const records = await makeRecordsAccessForOwner('device-manager')
  const ctx = {
    api: { settingsStore: store.api },
    id: 'device-manager',
    logger: makeLogger(),
    eventBus: bus,
    addonConfig: {},
    dataDir: '/tmp',
    settings,
    records,
    kernel: { deviceRegistry: registry },
  }
  const initResult = await addon.initialize(ctx as unknown as AddonContext)
  const providers: readonly ProviderRegistration[] | undefined = Array.isArray(initResult)
    ? initResult
    : (initResult?.providers ?? undefined)
  const first = providers?.[0]
  if (!first) throw new Error('no provider registrations')

  return {
    provider: first.provider as IDeviceManagerProvider,
    store,
    settings,
    registry,
    census: counting.census,
    reset: counting.reset,
  }
}

/** Three parents, four persisted children each — none of them live, which is
 *  the live hub's shape: 896 of 896 children are owned by forked addons. */
const PARENT_IDS: readonly number[] = [800, 801, 802]
const CHILDREN_PER_PARENT = 4

function childIdsOf(parentId: number): readonly number[] {
  return Array.from({ length: CHILDREN_PER_PARENT }, (_, i) => parentId * 10 + i + 1)
}

async function seedTree(h: Harness): Promise<void> {
  for (const parentId of PARENT_IDS) {
    await seedDeviceRow(h.store, { deviceId: parentId, type: 'container' })
    for (const childId of childIdsOf(parentId)) {
      await seedDeviceRow(h.store, { deviceId: childId, type: 'sensor', parentDeviceId: parentId })
      // A real child's settings row: HA accessory children persist
      // `entityId` + `system`, which `buildSourceInfoFromConfig` reads back
      // into `sourceInfo`. Config that is DROPPED must be visible as a
      // difference, so every child carries some.
      await h.settings.writeDeviceStore(childId, {
        entityId: `sensor.child_${childId}`,
        system: 'homeassistant',
        retentionDays: childId,
      })
    }
  }
}

describe('device configs for the read projections — the owner answers from its copy', () => {
  let h: Harness

  beforeEach(async () => {
    h = await setup()
    await seedTree(h)
    h.reset()
  })

  it('reads the device store ONCE for the batch and every parent asked after it', async () => {
    await h.provider.getChildrenBatch({ parentDeviceIds: [...PARENT_IDS] })
    for (const parentId of PARENT_IDS) await h.provider.getChildren({ parentDeviceId: parentId })
    await h.provider.getChildrenBatch({ parentDeviceIds: [...PARENT_IDS] })
    expect(h.census().byCollection[DEVICE_SETTINGS] ?? 0).toBe(1)
  })

  it('a new window costs ONE read for every parent asked in turn, not one each', async () => {
    for (const parentId of PARENT_IDS) await h.provider.getChildren({ parentDeviceId: parentId })
    const now = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now + DEVICE_CONFIG_REVALIDATE_MS)
    try {
      h.reset()
      for (const parentId of PARENT_IDS) await h.provider.getChildren({ parentDeviceId: parentId })
      expect(h.census().byCollection[DEVICE_SETTINGS] ?? 0).toBe(1)
    } finally {
      clock.mockReturnValue(now)
    }
  })

  it('reads one persisted device ONCE however often `getDevice` is asked', async () => {
    const first = await h.provider.getDevice({ deviceId: 8001 })
    const second = await h.provider.getDevice({ deviceId: 8001 })
    expect(first?.sourceInfo).toMatchObject({ id: 'sensor.child_8001' })
    expect(second).toEqual(first)
    expect(h.census().byCollection[DEVICE_SETTINGS] ?? 0).toBe(1)
  })

  it('answers the same configs warm as cold', async () => {
    const cold = await h.provider.getChildrenBatch({ parentDeviceIds: [...PARENT_IDS] })
    const warm = await h.provider.getChildrenBatch({ parentDeviceIds: [...PARENT_IDS] })
    expect(warm).toEqual(cold)
    for (const parentId of PARENT_IDS) {
      for (const child of warm[String(parentId)] ?? []) {
        expect(child.config).toEqual(await h.settings.readDeviceStore(child.id))
      }
    }
  })

  it('a config persisted through the provider is what the next read answers', async () => {
    await h.provider.getChildren({ parentDeviceId: 800 })
    await h.provider.getDevice({ deviceId: 8001 })
    await h.provider.persistConfig({
      deviceId: 8001,
      data: { entityId: 'sensor.renamed', system: 'homeassistant' },
    })
    h.reset()
    const children = await h.provider.getChildren({ parentDeviceId: 800 })
    const renamed = children.find((c) => c.id === 8001)
    expect(renamed?.config).toMatchObject({ entityId: 'sensor.renamed' })
    expect(renamed?.sourceInfo).toMatchObject({ id: 'sensor.renamed' })
    const device = await h.provider.getDevice({ deviceId: 8001 })
    expect(device?.sourceInfo).toMatchObject({ id: 'sensor.renamed' })
    // The write re-read its own device, and only that one.
    expect(children.find((c) => c.id === 8002)?.config).toMatchObject({
      entityId: 'sensor.child_8002',
    })
    expect(h.census().byCollection[DEVICE_SETTINGS] ?? 0).toBe(1)
  })
})
