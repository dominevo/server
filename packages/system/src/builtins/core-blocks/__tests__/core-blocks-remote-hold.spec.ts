/**
 * A remote hold must end with the addon around it: the registered
 * device-removal hook (with and without a climate-window service) and the
 * addon's shutdown both reach the remote provider (planning#1273).
 */
import {
  EMPTY_MEDIA_COMMANDS,
  type IDeviceRemovalHookProvider,
  type IRemoteProvider,
} from '@dominevo/types'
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
import { MEDIA_COMMANDS_STORE_KEY } from '../remote-wiring.js'
import { recordingLogger } from './fixtures.js'

const NO_STEPS_ENGINE = {
  declareOwner: { mutate: async () => ({ bootId: 'b', snapshot: 'none', steps: [] }) },
  startMigration: { mutate: async () => ({ proceed: false, state: 'skipped', reason: null }) },
  finishMigration: { mutate: async () => ({ status: 'applied', error: null, rowsChanged: 0 }) },
}

const TV = 12

function hasMethods(value: unknown, names: readonly string[]): boolean {
  if (typeof value !== 'object' || value === null) return false
  return names.every((name) => typeof Reflect.get(value, name) === 'function')
}
function isRemovalHook(value: unknown): value is IDeviceRemovalHookProvider {
  return hasMethods(value, ['onDeviceRemoved', 'listDeviceData'])
}
function isRemote(value: unknown): value is IRemoteProvider {
  return hasMethods(value, ['holdStart', 'holdRenew', 'holdStop'])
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
  await deviceStore.writeDeviceStore(TV, {
    [MEDIA_COMMANDS_STORE_KEY]: {
      ...EMPTY_MEDIA_COMMANDS,
      roles: {
        left: { action: { kind: 'cap', deviceId: 3, cap: 'ir-transmitter', method: 'send' } },
      },
    },
  })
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
  const addon = new CoreBlocksAddon()
  const regs = registrationsOf(await addon.initialize(ctx))
  return {
    addon,
    hook: providerOf(regs, 'device-removal-hook', isRemovalHook),
    remote: providerOf(regs, 'remote', isRemote),
  }
}

async function heldBy(remote: IRemoteProvider): Promise<string> {
  const started = await remote.holdStart({ deviceId: TV, role: 'left' })
  if (started.status !== 'started') throw new Error('expected a started hold')
  return started.holdId
}

async function isHeld(remote: IRemoteProvider, holdId: string): Promise<boolean> {
  return (await remote.holdRenew({ holdId })).active
}

describe('core-blocks × remote hold', () => {
  it('removing the device through the registered hook ends its hold', async () => {
    const { hook, remote } = await boot()
    const holdId = await heldBy(remote)
    expect(await isHeld(remote, holdId)).toBe(true)
    await hook.onDeviceRemoved({ deviceId: TV, deletedAt: 1, providerAddonId: 'p' })
    expect(await isHeld(remote, holdId)).toBe(false)
  })

  it('does so too when the addon has no climate-window service', async () => {
    const { addon, hook, remote } = await boot()
    Reflect.set(addon, 'climateWindow', null)
    const wrap = Reflect.get(addon, 'withClimateWindowRemoval')
    if (typeof wrap !== 'function') throw new Error('withClimateWindowRemoval is gone')
    const wrapped = Reflect.apply(wrap, addon, [hook])
    if (!isRemovalHook(wrapped)) throw new Error('the wrapper is not a removal hook')
    const holdId = await heldBy(remote)
    await wrapped.onDeviceRemoved({ deviceId: TV, deletedAt: 1, providerAddonId: 'p' })
    expect(await isHeld(remote, holdId)).toBe(false)
  })

  it("another device's removal leaves the hold alone", async () => {
    const { hook, remote } = await boot()
    const holdId = await heldBy(remote)
    await hook.onDeviceRemoved({ deviceId: 99, deletedAt: 1, providerAddonId: 'p' })
    expect(await isHeld(remote, holdId)).toBe(true)
    await remote.holdStop({ holdId })
  })

  it('the addon shutdown stops every hold', async () => {
    const { addon, remote } = await boot()
    const holdId = await heldBy(remote)
    await addon.shutdown()
    expect(await isHeld(remote, holdId)).toBe(false)
  })
})
