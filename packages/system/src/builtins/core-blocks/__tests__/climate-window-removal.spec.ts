/**
 * The climate-window cleanup must ride the REGISTERED device-removal hook of
 * core-blocks (the one the tombstone reconcile and the admin cleanup reach),
 * over the real settings seam (`climateWindowStoreOver`: partial-write merge,
 * batch read, hasWindowData filter) — not the service alone.
 */
import { type DeviceRemovedInput, type IDeviceRemovalHookProvider } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsAccessForOwner } from '../../sqlite-storage/__tests__/support/records-world.js'
import { makeSettingsStoreApi } from '../../device-manager/__tests__/settings-store-api.js'
import {
  makeAddonContext,
  providerOf,
  registrationsOf,
} from '../../device-manager/__tests__/typed-addon-context.js'
import { CoreBlocksAddon } from '../core-blocks.addon.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { recordingLogger } from './fixtures.js'

/** An engine that finds nothing to migrate: the migrations have their own specs. */
const NO_STEPS_ENGINE = {
  declareOwner: { mutate: async () => ({ bootId: 'b', snapshot: 'none', steps: [] }) },
  startMigration: { mutate: async () => ({ proceed: false, state: 'skipped', reason: null }) },
  finishMigration: { mutate: async () => ({ status: 'applied', error: null, rowsChanged: 0 }) },
}

const CLIMATE = 100
const CONTACT = 200
const OTHER_CONTACT = 201

function isRemovalHook(value: unknown): value is IDeviceRemovalHookProvider {
  if (typeof value !== 'object' || value === null) return false
  return ['onDeviceRemoved', 'listDeviceData'].every(
    (name) => typeof Reflect.get(value, name) === 'function',
  )
}

/** A device store with the merge, clear, batch and list semantics of the real one. */
function memoryDeviceStore() {
  const rows = new Map<number, Record<string, unknown>>()
  return {
    rows,
    readDeviceStore: async (id: number) => Object.assign({}, rows.get(id)),
    writeDeviceStore: async (id: number, patch: Record<string, unknown>) => {
      rows.set(id, { ...rows.get(id), ...patch })
    },
    clearDeviceStore: async (id: number) => {
      rows.delete(id)
    },
    readDeviceStoreBatch: async (ids: readonly number[]) =>
      new Map(ids.map((id) => [id, Object.assign({}, rows.get(id))] as const)),
    listDeviceStoreIds: async () => [...rows.keys()],
  }
}

async function boot() {
  const records = await makeRecordsAccessForOwner('core-blocks')
  await records.declare(coreBlocksRecordKinds)
  const { logger } = recordingLogger()
  const store = await makeSettingsStoreApi()
  const deviceStore = memoryDeviceStore()
  const ctx = makeAddonContext({
    id: 'core-blocks',
    logger,
    settings: {
      ...deviceStore,
      readAddonStore: async () => ({}),
      writeAddonStore: async () => undefined,
    } as never,
    records,
    api: { settingsStore: store.api, migrations: NO_STEPS_ENGINE },
  })
  const regs = registrationsOf(await new CoreBlocksAddon().initialize(ctx))
  return { hook: providerOf(regs, 'device-removal-hook', isRemovalHook), deviceStore }
}

function tombstone(deviceId: number): DeviceRemovedInput {
  return { deviceId, deletedAt: 1, providerAddonId: 'p' }
}

describe('core-blocks removal hook × climate-window', () => {
  it("a contact's tombstone clears it from the climate through the registered hook", async () => {
    const { hook, deviceStore } = await boot()
    await deviceStore.writeDeviceStore(CLIMATE, { windowContacts: [CONTACT, OTHER_CONTACT] })
    await deviceStore.writeDeviceStore(CLIMATE, { windowAlertMinutes: 12 })
    const result = await hook.onDeviceRemoved(tombstone(CONTACT))
    expect(deviceStore.rows.get(CLIMATE)).toEqual({
      windowContacts: [OTHER_CONTACT],
      windowAlertMinutes: 12,
    })
    expect(result.counts['climateWindowContacts']).toBe(1)
  })

  it("a climate's tombstone clears its entry; the base counts stay merged in", async () => {
    const { hook, deviceStore } = await boot()
    await deviceStore.writeDeviceStore(CLIMATE, { windowContacts: [CONTACT] })
    const result = await hook.onDeviceRemoved(tombstone(CLIMATE))
    expect(deviceStore.rows.has(CLIMATE)).toBe(false)
    expect(result.counts['climateWindow']).toBe(1)
    expect(result.counts['compositions']).toBe(0)
  })

  it('listDeviceData keeps the base stores and adds the climate-window rows', async () => {
    const { hook, deviceStore } = await boot()
    await deviceStore.writeDeviceStore(CLIMATE, { windowContacts: [CONTACT] })
    await deviceStore.writeDeviceStore(999, { unrelated: 1 })
    const data = await hook.listDeviceData()
    expect(data).toEqual(
      expect.arrayContaining([
        { store: 'climateWindow', deviceId: CLIMATE, count: 1 },
        { store: 'climateWindowContacts', deviceId: CONTACT, count: 1 },
      ]),
    )
    expect(data.some((e) => e.deviceId === 999)).toBe(false)
  })
})
