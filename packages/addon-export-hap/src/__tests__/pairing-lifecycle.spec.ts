/**
 * The edges of "unexposing keeps the pairing" (planning#873): the kind a kept pairing was
 * published as survives a second forget, a re-expose under another shape wipes the old shape,
 * Regenerate forgets the kept list, a deleted device leaves the bridge, and the catch-up runs
 * from `onHubReachable`.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { BridgeInstance } from '../bridge-instance.js'
import { ExportHapAddon } from '../hap-export.addon.js'
import type { ExposedConfigEntry, HapBridgeExportsBody } from '../hap-export-records.js'
import { HAP_EXPORTABLE_DEVICE_TYPES, pickMapperKind } from '../mappers/kind.js'
import {
  bridgeOf,
  RecordingLogger,
  seedPairing,
  stored,
  stubOf,
  useTempHapStorage,
} from './hap-pairing-fixture.js'

type DeviceManager = ExportHapAddon['ctx']['api']['deviceManager']

const logger = new RecordingLogger()
const BRIDGE = 'hap-b3'
const GONE = [false, false, false]
const KEPT = [true, true, true]

const GENERIC_TYPE = HAP_EXPORTABLE_DEVICE_TYPES.find((t) => pickMapperKind(t) === 'generic')

class TestAddon extends ExportHapAddon {
  deviceType: string | null = null
  persisted = new Map<string, HapBridgeExportsBody>()
  disposers: Array<() => void | Promise<void>> = []
  tombstones: ReadonlyArray<{ deviceId: number; deletedAt: number; providerAddonId: string }> = []
  puts: Array<{ id: string; data: HapBridgeExportsBody }> = []

  override get ctx() {
    return stubOf<ExportHapAddon['ctx']>({
      logger,
      addDisposer: (d: () => void | Promise<void>) => {
        this.disposers.push(d)
        return () => {}
      },
      api: stubOf<ExportHapAddon['ctx']['api']>({
        deviceManager: stubOf<DeviceManager>({
          listDeletedSince: stubOf<DeviceManager['listDeletedSince']>({
            query: async () => this.tombstones,
          }),
        }),
      }),
    })
  }
  add(inst: BridgeInstance): void {
    this.bridges.set(inst.id, inst)
  }
  provider() {
    return this.buildExportProvider()
  }
  wipe(inst: BridgeInstance, reason: string) {
    return this.wipeBridgePairings(inst, reason)
  }
  forget(bridgeId: string, deviceId: number) {
    return this.forgetRemovedDevice(bridgeId, deviceId)
  }
  protected override async stopInstance(): Promise<void> {}
  protected override async persistedExposures() {
    return this.persisted
  }
  protected override async fetchDeviceSummary() {
    return this.deviceType === null ? null : { name: 'dev', type: this.deviceType }
  }
  protected override async attachMapper() {
    return { childAccessoryUuids: [] }
  }
  protected override async detachMapper(): Promise<void> {}
  protected override exposureHandle() {
    return stubOf<ReturnType<ExportHapAddon['exposureHandle']>>({
      put: async (row: { id: string; data: HapBridgeExportsBody }) => {
        this.puts.push(row)
        return stubOf({})
      },
      get: async (id: string) => {
        const data = this.persisted.get(id)
        return data === undefined
          ? null
          : { id, deviceId: null, at: null, expiresAt: null, rev: 1, updatedAt: 0, data }
      },
      delete: async () => true,
    })
  }
  protected override async syncStateOf() {
    return new Map()
  }
}

function entry(deviceId: string, mapperKind: 'camera' | 'generic'): ExposedConfigEntry {
  return { deviceId, displayName: `dev ${deviceId}`, mapperKind, addedAt: 0 }
}

beforeAll(useTempHapStorage)
beforeEach(() => {
  logger.lines.length = 0
})

describe('forgetPairing on a device that is already unexposed', () => {
  it('wipes the REAL shape of a kept non-camera device, not the camera uuid', async () => {
    const addon = new TestAddon()
    const inst = bridgeOf(BRIDGE, {
      name: 'HomeKit exposure',
      devices: [],
      actions: [],
      keptPairings: [{ deviceId: '800', mapperKind: 'generic' }],
    })
    addon.add(inst)
    const genericUuid = inst.accessoryUuidOf('generic', 800)
    const cameraUuid = inst.accessoryUuidOf('camera', 800)
    seedPairing(genericUuid)
    seedPairing(cameraUuid)

    await addon
      .provider()
      .unexposeDevice({ instanceId: BRIDGE, deviceId: '800', forgetPairing: true })

    expect(stored(genericUuid)).toEqual(GONE)
    expect(stored(cameraUuid)).toEqual(KEPT)
    expect(inst.exposure.keptPairings).toEqual([])
  })

  it('a second plain unexpose still remembers the kept shape', async () => {
    const addon = new TestAddon()
    const inst = bridgeOf(BRIDGE, {
      name: 'HomeKit exposure',
      devices: [],
      actions: [],
      keptPairings: [{ deviceId: '801', mapperKind: 'generic' }],
    })
    addon.add(inst)

    await addon.provider().unexposeDevice({ instanceId: BRIDGE, deviceId: '801' })

    expect(inst.exposure.keptPairings).toEqual([{ deviceId: '801', mapperKind: 'generic' }])
  })

  it('unexposeEntity takes the same forgetPairing and wipes', async () => {
    const addon = new TestAddon()
    const inst = bridgeOf(BRIDGE, {
      name: 'HomeKit exposure',
      devices: [entry('802', 'camera')],
      actions: [],
    })
    addon.add(inst)
    const uuid = inst.accessoryUuidOf('camera', 802)
    seedPairing(uuid)

    await addon.provider().unexposeEntity?.({
      instanceId: BRIDGE,
      entity: { kind: 'device', deviceId: '802' },
      forgetPairing: true,
    })

    expect(stored(uuid)).toEqual(GONE)
  })
})

describe('a device re-exposed under another shape', () => {
  it('wipes the pairing kept under the old shape', async () => {
    expect(GENERIC_TYPE).toBeDefined()
    const addon = new TestAddon()
    addon.deviceType = GENERIC_TYPE ?? null
    const inst = bridgeOf(BRIDGE, {
      name: 'HomeKit exposure',
      devices: [],
      actions: [],
      keptPairings: [{ deviceId: '810', mapperKind: 'camera' }],
    })
    addon.add(inst)
    const oldUuid = inst.accessoryUuidOf('camera', 810)
    seedPairing(oldUuid)

    await addon.provider().exposeDevice?.({ instanceId: BRIDGE, deviceId: '810' })

    expect(stored(oldUuid)).toEqual(GONE)
    expect(inst.exposure.keptPairings).toEqual([])
    expect(logger.lines.some((l) => l.level === 'warn' && l.tags['deviceId'] === 810)).toBe(true)
  })

  it('keeps the pairing when the shape is unchanged', async () => {
    const addon = new TestAddon()
    const inst = bridgeOf(BRIDGE, {
      name: 'HomeKit exposure',
      devices: [],
      actions: [],
      keptPairings: [{ deviceId: '811', mapperKind: 'camera' }],
    })
    addon.add(inst)
    const uuid = inst.accessoryUuidOf('camera', 811)
    seedPairing(uuid)

    await addon.provider().exposeDevice?.({ instanceId: BRIDGE, deviceId: '811' })

    expect(stored(uuid)).toEqual(KEPT)
  })
})

describe('Regenerate', () => {
  it('wipes every pairing, kept ones included, and forgets the kept list', async () => {
    const addon = new TestAddon()
    const inst = bridgeOf(BRIDGE, {
      name: 'HomeKit exposure',
      devices: [],
      actions: [],
      keptPairings: [{ deviceId: '820', mapperKind: 'camera' }],
    })
    addon.add(inst)
    const uuid = inst.accessoryUuidOf('camera', 820)
    seedPairing(uuid)

    await addon.wipe(inst, 'bridge hap-b3 setup code regenerated')

    expect(stored(uuid)).toEqual(GONE)
    expect(inst.exposure.keptPairings).toEqual([])
  })
})

describe('a deleted device leaves a bridge that is not running', () => {
  it('drops its exposure entry and kept record from the persisted record', async () => {
    const addon = new TestAddon()
    addon.persisted.set('hap-off', {
      name: 'HomeKit exposure',
      devices: [entry('830', 'camera'), entry('831', 'camera')],
      actions: [],
      keptPairings: [{ deviceId: '830', mapperKind: 'camera' }],
    })

    await addon.forget('hap-off', 830)

    expect(addon.puts).toHaveLength(1)
    expect(addon.puts[0]?.data.devices.map((e) => e.deviceId)).toEqual(['831'])
    expect(addon.puts[0]?.data.keptPairings).toEqual([])
  })

  it('detaches a device still exposed on a running bridge, wiping its pairing', async () => {
    const addon = new TestAddon()
    const inst = bridgeOf(BRIDGE, {
      name: 'HomeKit exposure',
      devices: [entry('832', 'camera')],
      actions: [],
    })
    addon.add(inst)
    const uuid = inst.accessoryUuidOf('camera', 832)
    seedPairing(uuid)

    await addon.forget(BRIDGE, 832)

    expect(inst.exposure.devices).toEqual([])
    expect(stored(uuid)).toEqual(GONE)
  })
})

describe('the removal catch-up', () => {
  it('runs from onHubReachable and wipes a missed deletion on a disabled bridge', async () => {
    const addon = new TestAddon()
    const disabled = bridgeOf('hap-off')
    const uuid = disabled.accessoryUuidOf('camera', 840)
    seedPairing(uuid)
    addon.persisted.set('hap-off', { name: 'HomeKit exposure', devices: [], actions: [] })
    addon.tombstones = [{ deviceId: 840, deletedAt: 1, providerAddonId: 'any' }]

    await addon.onHubReachable()
    await new Promise((resolve) => setTimeout(resolve, 20))
    for (const dispose of addon.disposers) dispose()

    expect(stored(uuid)).toEqual(GONE)
  })
})
