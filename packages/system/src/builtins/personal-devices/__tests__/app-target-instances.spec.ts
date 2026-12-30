/**
 * The `dominevo-app` targets are DERIVED from the push registrations (planning#971): one
 * instance per registration, no stored row. Disarm: make `listInstances` read a stored list
 * instead of the registrations and the "gone after unregister / removal" rows fail.
 */
import {
  type CapCaller,
  listNotificationTargets,
  makeInMemoryRecords,
  type InstanceApi,
  type IIntegrationInstancesProvider,
  targetLateMediaOf,
  type TargetLateMedia,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { buildAppTargetInstances } from '../notify/app-target-instances.js'
import { DOMINEVO_APP_KIND, appTargetId } from '../notify/app-target-kind.js'
import { personalDevicePushRecordKinds } from '../push/push-record-kinds.js'
import { PushRegistrationStore } from '../push/push-registration-store.js'
import { buildPersonalDeviceRemovalHook } from '../removal-hook.js'
import { spyLogger } from './push-test-support.js'

const alice: CapCaller = { userId: 'alice', isAdmin: false }
const bob: CapCaller = { userId: 'bob', isAdmin: false }
const admin: CapCaller = { userId: 'root', isAdmin: true }

const BODY = {
  installationId: 'i-1',
  platform: 'ios',
  appId: 'app.dominevo.viewer',
  environment: 'production',
  relayDeviceId: '11111111-1111-4111-8111-111111111111',
  sendCredential: `rdc_${'c'.repeat(43)}`,
  publicKeyJwk: '{}',
  keyFingerprint: 'fp',
  apnsToken: 'ab'.repeat(32),
  state: 'active' as const,
  registeredAt: 1,
  updatedAt: 1,
}

interface AppDevice {
  readonly name: string
  readonly ownerUserId: string | null
  readonly lateMedia?: TargetLateMedia
}

async function setup() {
  const memory = makeInMemoryRecords('provider-personal-devices', {
    now: () => 1_800_000_000_000,
  })
  await memory.records.declare(personalDevicePushRecordKinds)
  const store = PushRegistrationStore.of(memory.records)
  const devices = new Map<number, AppDevice>([
    [31, { name: "Alice's phone", ownerUserId: 'alice' }],
    [32, { name: "Bob's tablet", ownerUserId: 'bob' }],
  ])
  const logger = spyLogger()
  const broken = new Set<number>()
  const provider: IIntegrationInstancesProvider = buildAppTargetInstances({
    logger,
    registrations: async () => (await store.list()).map((row) => row.deviceId),
    device: async (deviceId) => {
      if (broken.has(deviceId)) throw new Error('lookup failed')
      return devices.get(deviceId) ?? null
    },
    test: vi.fn(async () => ({ success: true })),
  })
  return { store, provider, devices, logger, broken }
}

describe('dominevo-app instances', () => {
  it('one registration is one instance, owned by the device owner', async () => {
    const { store, provider } = await setup()
    await store.put(31, BODY)
    const mine = await provider.listInstances({ caller: alice })
    expect(mine).toHaveLength(1)
    expect(mine[0]).toMatchObject({
      id: appTargetId(31),
      name: "Alice's phone",
      kind: DOMINEVO_APP_KIND,
      enabled: true,
      configured: true,
      formValues: { ownerUserId: 'alice' },
    })
  })

  it('says what the phone does with a file still being made, and nothing when it waits', async () => {
    const { store, provider, devices } = await setup()
    await store.put(31, BODY)
    await store.put(32, { ...BODY, installationId: 'i-2' })
    devices.set(31, { name: 'Phone', ownerUserId: 'alice', lateMedia: 'left-out' })
    const read = await provider.listInstances({ caller: admin })
    expect(read.map((i) => [i.id, targetLateMediaOf({ formValues: i.formValues ?? {} })])).toEqual([
      [appTargetId(31), 'left-out'],
      [appTargetId(32), undefined],
    ])
  })

  it("a user does not see another user's phone; an admin sees both", async () => {
    const { store, provider } = await setup()
    await store.put(31, BODY)
    await store.put(32, { ...BODY, installationId: 'i-2' })
    expect((await provider.listInstances({ caller: bob })).map((i) => i.id)).toEqual([
      appTargetId(32),
    ])
    expect(await provider.listInstances({ caller: admin })).toHaveLength(2)
  })

  it('is read as a notification target of the owner through the cap vocabulary', async () => {
    const { store, provider } = await setup()
    await store.put(31, BODY)
    const api: InstanceApi = {
      capabilities: {
        getCapability: {
          query: async () => ({ providers: ['provider-personal-devices'] }),
        },
      },
      integrationInstances: {
        describe: { query: async () => provider.describe() },
        listInstances: {
          query: async () => provider.listInstances({ caller: admin }),
        },
      },
    }
    const read = await listNotificationTargets(api)
    expect(read.unreadable).toEqual([])
    expect(read.targets).toEqual([
      {
        id: appTargetId(31),
        name: "Alice's phone",
        kind: DOMINEVO_APP_KIND,
        addonId: 'provider-personal-devices',
        enabled: true,
        ownerUserId: 'alice',
      },
    ])
  })

  it('is gone after unregister and after the removal hook, with no row to leak', async () => {
    const { store, provider } = await setup()
    await store.put(31, BODY)
    await store.put(32, { ...BODY, installationId: 'i-2' })
    expect(await provider.listInstances({ caller: admin })).toHaveLength(2)
    expect(await store.delete(31)).toBe(true)
    expect((await provider.listInstances({ caller: admin })).map((i) => i.id)).toEqual([
      appTargetId(32),
    ])
    const hook = buildPersonalDeviceRemovalHook(
      spyLogger(),
      {
        revokeForRemoval: async (deviceId) => ((await store.delete(deviceId)) ? 1 : 0),
      },
      { cancelForPhone: () => 0 },
      { revoke: () => 0, forget: () => undefined },
      { removeDevice: async () => 0 },
    )
    await hook.onDeviceRemoved({
      deviceId: 32,
      deletedAt: 1,
      providerAddonId: 'provider-personal-devices',
    })
    expect(await provider.listInstances({ caller: admin })).toEqual([])
  })

  it('one device lookup that throws does not hide the other phones', async () => {
    const { store, provider, logger, broken } = await setup()
    await store.put(31, BODY)
    await store.put(32, { ...BODY, installationId: 'i-2' })
    broken.add(31)
    expect((await provider.listInstances({ caller: admin })).map((i) => i.id)).toEqual([
      appTargetId(32),
    ])
    expect(logger.warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: 31 } }),
    )
    expect(await provider.getInstance({ id: appTargetId(31), caller: admin })).toBeNull()
  })

  it('skips a registration whose device is gone', async () => {
    const { store, provider, devices } = await setup()
    await store.put(31, BODY)
    devices.delete(31)
    expect(await provider.listInstances({ caller: admin })).toEqual([])
  })

  it('refuses create, update, delete and set-enabled with the managed reason', async () => {
    const { store, provider } = await setup()
    await store.put(31, BODY)
    const id = appTargetId(31)
    const managed = /managed by the device's push registration/
    await expect(provider.createInstance({ name: 'x', caller: admin })).rejects.toThrow(managed)
    await expect(provider.updateInstance({ id, values: {}, caller: admin })).rejects.toThrow(
      managed,
    )
    await expect(provider.deleteInstance({ id, caller: admin })).rejects.toThrow(managed)
    await expect(
      provider.setInstanceEnabled({ id, enabled: false, caller: admin }),
    ).rejects.toThrow(managed)
    // The owner (a user) is refused for the same reason, not for ownership.
    await expect(provider.deleteInstance({ id, caller: alice })).rejects.toThrow(managed)
    expect(await provider.listInstances({ caller: admin })).toHaveLength(1)
  })
})
