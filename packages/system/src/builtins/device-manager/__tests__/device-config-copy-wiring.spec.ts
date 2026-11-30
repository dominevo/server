/**
 * The wires that keep the owner's copy of the device configs
 * (`device-config-memo.ts`) honest when a config changes WITHOUT a write
 * through the wrapped settings view: the central delete of a removed device's
 * settings, the same delete from the admin clean-up, and a migration editing
 * the rows in the engine. Each is one line in the addon; with any of them gone
 * every other spec stays green and a dead device's config is answered for a
 * minute.
 *
 * Also pinned: what the copy holds is the STORED blob, keychain markers
 * included. A secret is resolved by `loadConfig` on every call and is never
 * held, so a keychain rotation needs no row write to be seen.
 *
 * The harness's settings door and the central settings store are two fakes, so
 * a spec mirrors on the door what the central delete did to the real rows.
 */
import {
  createSecretsAccess,
  EventCategory,
  type KeychainTransport,
  makeSecretMarker,
  type SecretsAccess,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SystemEventBus } from '../../../events/system-event-bus.js'
import { fakeHook, type Harness, registerCamera, setup } from './device-manager-harness.js'
import { seedDeviceRow } from './settings-store-api.js'

const PARENT = 9000
const DEVICE = 9100
const OWNER = 'provider-test'
const DEVICE_ROWS = 'device-manager:devices'
const DEVICE_SETTINGS = 'addon-device-settings'

/** A persisted device nobody runs in this process — the read goes to the stored config. */
async function seedPersisted(h: Harness, config: Record<string, unknown>): Promise<void> {
  await seedDeviceRow(h.settingsStore, { deviceId: PARENT, type: 'container', addonId: OWNER })
  await seedRow(h)
  await h.settings.writeDeviceStore(DEVICE, config)
}

async function seedRow(h: Harness): Promise<void> {
  await seedDeviceRow(h.settingsStore, {
    deviceId: DEVICE,
    type: 'sensor',
    addonId: OWNER,
    parentDeviceId: PARENT,
  })
}

function entity(name: string): Record<string, unknown> {
  return { entityId: name, system: 'homeassistant' }
}

/** The entity the owner answers for the device — read from its stored config. */
async function answeredEntity(h: Harness): Promise<unknown> {
  const device = await h.provider.getDevice({ deviceId: DEVICE })
  return device?.sourceInfo?.id
}

describe('the device config copy follows a change it did not write', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('a removed device answers nothing of its old config when its id is seen again', async () => {
    const h = await setup()
    await seedPersisted(h, entity('sensor.old'))
    expect(await answeredEntity(h)).toBe('sensor.old')

    // The step that clears this addon's own scope cannot read it: only the
    // central delete of every addon's rows is left to name the device.
    h.settings.readDeviceStore.mockRejectedValueOnce(new Error('sqlite busy'))
    await h.provider.removeDevice({ deviceId: DEVICE })
    expect(await h.provider.getDevice({ deviceId: DEVICE })).toBeNull()
    await h.settings.clearDeviceStore(DEVICE)

    await seedRow(h)
    expect(await answeredEntity(h)).not.toBe('sensor.old')
  })

  it('the admin clean-up of a deleted device drops its config from the copy', async () => {
    const h = await setup({ hooks: [fakeHook('recorder')] })
    await registerCamera(h, 'provider-rtsp', 'cam-live')
    await seedRow(h)
    await h.settings.writeDeviceStore(DEVICE, entity('sensor.old'))
    expect(await answeredEntity(h)).toBe('sensor.old')

    // The device left the ledger before tombstones existed; its settings stayed.
    await h.settingsStore.backend.delete({ collection: DEVICE_ROWS, key: String(DEVICE) })
    await h.settingsStore.backend.set({
      collection: DEVICE_SETTINGS,
      key: `motion-wasm:${DEVICE}.sensitivity`,
      value: { addonId: 'motion-wasm', deviceId: String(DEVICE), key: 'sensitivity', value: 3 },
    })
    const res = await h.provider.cleanupDeletedDevicesData({ confirm: true })
    expect(res).toMatchObject({ status: 'cleaned', reason: null })
    expect(res.devices.map((d) => d.deviceId)).toContain(DEVICE)
    await h.settings.clearDeviceStore(DEVICE)

    await seedRow(h)
    expect(await answeredEntity(h)).not.toBe('sensor.old')
  })

  it('a migration that edited the rows in the engine is answered on the next read', async () => {
    const bus = new SystemEventBus()
    const h = await setup({ eventBus: bus })
    await seedPersisted(h, entity('sensor.old'))
    expect(await answeredEntity(h)).toBe('sensor.old')

    await h.settings.writeDeviceStore(DEVICE, entity('sensor.migrated'))
    expect(await answeredEntity(h)).toBe('sensor.old')

    bus.emit({
      id: 'migration-1',
      timestamp: new Date(),
      source: { type: 'addon', id: 'sqlite-settings' },
      category: EventCategory.MigrationApplied,
      data: { ids: ['m-1'] },
    })
    await new Promise<void>((resolve) => queueMicrotask(resolve))

    expect(await answeredEntity(h)).toBe('sensor.migrated')
  })
})

describe('the device config copy holds the stored blob, never a resolved secret', () => {
  const REF = `secret://${OWNER}/device/${DEVICE}/password`

  interface StoredSecret {
    readonly value: string
    readonly version: number
  }

  function keychain(values: Map<string, StoredSecret>, bus: SystemEventBus): SecretsAccess {
    const transport: KeychainTransport = {
      put: async ({ ref, value }) => {
        const version = (values.get(ref)?.version ?? 0) + 1
        values.set(ref, { value, version })
        return { ref, version }
      },
      resolve: async ({ refs }) =>
        Object.fromEntries(
          refs.map((ref) => {
            const stored = values.get(ref)
            return [ref, stored === undefined ? { kind: 'missing' } : { kind: 'value', ...stored }]
          }),
        ),
      delete: async ({ refs }) => ({ deleted: refs.filter((r) => values.delete(r)).length }),
      getState: async () => ({ state: 'ready' }),
    }
    return createSecretsAccess({
      owner: 'device-manager',
      transport,
      transportForOwner: () => transport,
      eventBus: bus,
    })
  }

  it('a keychain rotation with no row write is what the next loadConfig answers', async () => {
    const bus = new SystemEventBus()
    const values = new Map<string, StoredSecret>([[REF, { value: 'password-one', version: 1 }]])
    const h = await setup({ eventBus: bus, secrets: keychain(values, bus) })
    const marker = makeSecretMarker(REF)
    await seedPersisted(h, { ...entity('sensor.cam'), password: marker })

    // Fill the copy through both read projections, then read as the driver does.
    await h.provider.getDevice({ deviceId: DEVICE })
    const before = await h.provider.getChildren({ parentDeviceId: PARENT })
    expect(await h.provider.loadConfig({ deviceId: DEVICE })).toMatchObject({
      password: 'password-one',
    })

    // The keychain's own rotation: a new value and its change event. No
    // settings row is written and nothing names the device to the copy.
    values.set(REF, { value: 'password-two', version: 2 })
    bus.emit({
      id: 'keychain-1',
      timestamp: new Date(),
      source: { type: 'addon', id: 'keychain' },
      category: EventCategory.KeychainChanged,
      data: { ref: REF, version: 2 },
    })
    await new Promise<void>((resolve) => queueMicrotask(resolve))

    expect(await h.provider.loadConfig({ deviceId: DEVICE })).toMatchObject({
      password: 'password-two',
    })
    // What the copy hands a listing is the marker, before and after.
    const after = await h.provider.getChildren({ parentDeviceId: PARENT })
    for (const children of [before, after]) {
      expect(children.find((c) => c.id === DEVICE)?.config).toMatchObject({ password: marker })
      expect(JSON.stringify(children)).not.toContain('password-')
    }
  })
})
