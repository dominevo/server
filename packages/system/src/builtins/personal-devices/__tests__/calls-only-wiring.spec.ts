/**
 * Calls-only phones (D1337) and `callPass` (D1336) through the REAL addon: what the app targets
 * list, what `listMine` says, and the pass method the addon registers. Only the hub around the
 * addon is a stand-in.
 */
import {
  type CapCaller,
  type IIntegrationInstancesProvider,
  type IPersonalDeviceAppProvider,
  type IPersonalDeviceSelfProvider,
  makeInMemoryRecords,
} from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import type { PersonalDeviceHandle } from '../personal-device-ports.js'
import { personalDeviceRegistry } from '../personal-device-registry.js'
import { PersonalDevicesProviderAddon } from '../personal-devices.addon.js'
import { PushRegistrationStore } from '../push/push-registration-store.js'

const IPHONE = 7
const ANDROID = 8
const OWNER = 'provider-personal-devices'
const caller: CapCaller = { userId: 'alice', isAdmin: false, features: [] }

function quietLogger(): Record<string, unknown> {
  const noop = (): void => {}
  const logger: Record<string, unknown> = { info: noop, warn: noop, error: noop, debug: noop }
  logger['child'] = () => logger
  logger['withTags'] = () => logger
  return logger
}

function handleOf(deviceId: number): PersonalDeviceHandle {
  return {
    deviceId,
    snapshot: () => ({
      installationId: `inst-${deviceId}`,
      userId: 'alice',
      name: `Phone ${deviceId}`,
      kind: 'phone',
      model: 'Test',
      appVersion: '1',
      lastReportAt: null,
      pairedWith: null,
      positionAccess: null,
    }),
    refreshInfo: async () => undefined,
    rebind: async () => undefined,
    pairWith: async () => undefined,
    repointPairedWith: async () => undefined,
    dropFormerOwnerPosition: async () => false,
    applyReport: async () => ({
      locationsSorted: false,
      locationsIgnored: null,
      locationsApplied: 0,
      trail: 'recorded',
      newReadings: [],
    }),
  }
}

const disposers: (() => void | Promise<void>)[] = []

async function boot() {
  const { records } = makeInMemoryRecords(OWNER)
  const store: Record<string, unknown> = { pushActionKey: 'test-key' }
  const settings = {
    readAddonStore: async () => store,
    writeAddonStore: async (patch: Record<string, unknown>) => {
      Object.assign(store, patch)
    },
    readDeviceStore: async () => ({}),
    writeDeviceStore: async () => {},
    readDeviceStoreBatch: async () => new Map(),
    listDeviceStoreIds: async () => [],
    setSection: async () => {},
  }
  const addon = new PersonalDevicesProviderAddon()
  // Type boundary: the hub around the addon is a stand-in holding what this path reads.
  const result = await addon.initialize({
    id: OWNER,
    dataDir: '/tmp/dominevo-calls-only-wiring-none',
    addonConfig: {},
    kernel: {},
    records,
    settings,
    logger: quietLogger(),
    eventBus: { emit: () => {}, subscribe: () => () => {}, getRecent: () => [] },
    addDisposer: (fn: () => void) => disposers.push(fn),
    api: {
      deviceManager: {
        getDevice: {
          query: async (input: { deviceId: number }) => ({
            name: `Phone ${input.deviceId}`,
            ownerUserId: 'alice',
          }),
        },
      },
      system: { info: { query: async () => ({ defaultLanguage: 'en' }) } },
    },
  } as never)
  const providers =
    result !== undefined && 'providers' in result && result.providers !== undefined
      ? result.providers
      : []
  // Type boundary below: a registration's provider is typed by the capability it names.
  const provider = (name: string): unknown => {
    const found = providers.find((p) => p.capability.name === name)
    if (found === undefined) throw new Error(`no ${name} provider`)
    return found.provider
  }
  const pushStore = PushRegistrationStore.of(records)
  for (const [deviceId, platform] of [
    [IPHONE, 'ios'],
    [ANDROID, 'android'],
  ] as const) {
    await pushStore.put(deviceId, {
      installationId: `inst-${deviceId}`,
      platform,
      appId: 'app.dominevo.viewer',
      environment: 'production',
      relayDeviceId: '11111111-1111-4111-8111-111111111111',
      publicKeyJwk: '{}',
      keyFingerprint: 'fingerprint-1',
      state: 'active',
      registeredAt: 1,
      updatedAt: 1,
    })
  }
  return {
    app: provider('personal-device-app') as IPersonalDeviceAppProvider,
    self: provider('personal-device-self') as IPersonalDeviceSelfProvider,
    targets: provider('integration-instances') as IIntegrationInstancesProvider,
  }
}

beforeEach(() => {
  personalDeviceRegistry.addDevice(handleOf(IPHONE))
  personalDeviceRegistry.addDevice(handleOf(ANDROID))
})
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose()
  personalDeviceRegistry.removeDevice(IPHONE)
  personalDeviceRegistry.removeDevice(ANDROID)
})

describe('calls-only phones wired in the addon', () => {
  it('are no notification target', async () => {
    const w = await boot()
    const listed = await w.targets.listInstances({ addonId: OWNER })
    expect(listed.map((instance) => instance.name)).toEqual([`Phone ${IPHONE}`])
  })

  it('are marked in the list of my devices, and no other phone is', async () => {
    const w = await boot()
    const mine = await w.app.listMine({ caller })
    expect(mine.map((d) => [d.deviceId, d.callsOnly])).toEqual([
      [IPHONE, undefined],
      [ANDROID, true],
    ])
  })
})

describe('the pass method wired in the addon', () => {
  const ask = { deviceId: IPHONE, installationId: `inst-${IPHONE}`, callId: 'call-none' }

  it('asks whose phone it is, then the calls: no call, one answer', async () => {
    const w = await boot()
    expect(await w.self.callPass({ ...ask, caller })).toEqual({
      status: 'refused',
      reason: 'unknown',
    })
  })
})
