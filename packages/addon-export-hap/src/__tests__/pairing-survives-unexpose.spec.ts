/**
 * planning#873: a plain unexpose followed by an expose wiped device 615's HomeKit pairing
 * (AccessoryInfo, IdentifierCache, ControllerStorage) and every doorbell ring after it was
 * dropped. Unexposing keeps the pairing; only an explicit forget wipes it, a wipe that drops
 * paired controllers says so with its caller, and a Regenerate or a bridge delete still wipes
 * the pairing of a device that was unexposed in between.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { clearPairingFiles } from '../accessory-publisher.js'
import type { BridgeInstance } from '../bridge-instance.js'
import { ExportHapAddon } from '../hap-export.addon.js'
import type { ExposedConfigEntry } from '../hap-export-records.js'
import { refreshWipesPairing } from '../kept-pairings.js'
import {
  bridgeOf,
  RecordingLogger,
  seedPairing,
  stored,
  stubOf,
  useTempHapStorage,
} from './hap-pairing-fixture.js'

const logger = new RecordingLogger()

class TestAddon extends ExportHapAddon {
  override get ctx() {
    return stubOf<ExportHapAddon['ctx']>({ logger })
  }
  add(inst: BridgeInstance): void {
    this.bridges.set(inst.id, inst)
  }
  provider() {
    return this.buildExportProvider()
  }
  remove(id: string): Promise<void> {
    return this.removeInstance(id)
  }
  protected override exposureHandle() {
    return stubOf<ReturnType<ExportHapAddon['exposureHandle']>>({
      put: async () => stubOf({}),
      delete: async () => true,
    })
  }
  protected override async syncStateOf() {
    return new Map()
  }
}

const BRIDGE = 'hap-b2'

function exposedCamera(deviceId: string): ExposedConfigEntry {
  return { deviceId, displayName: `cam ${deviceId}`, mapperKind: 'camera', addedAt: 0 }
}

function addonWith(deviceId: string) {
  const addon = new TestAddon()
  const inst = bridgeOf(BRIDGE, {
    name: 'HomeKit exposure',
    devices: [exposedCamera(deviceId)],
    actions: [],
  })
  addon.add(inst)
  return { addon, inst, uuid: inst.accessoryUuidOf('camera', Number.parseInt(deviceId, 10)) }
}

beforeAll(useTempHapStorage)
beforeEach(() => {
  logger.lines.length = 0
})

describe('unexposing a device keeps its pairing', () => {
  it('a plain cap unexpose leaves AccessoryInfo, IdentifierCache and ControllerStorage', async () => {
    const { addon, inst, uuid } = addonWith('615')
    seedPairing(uuid)

    await addon.provider().unexposeDevice({ instanceId: BRIDGE, deviceId: '615' })

    expect(stored(uuid)).toEqual([true, true, true])
    expect(inst.exposure.keptPairings).toEqual([{ deviceId: '615', mapperKind: 'camera' }])
    const line = logger.lines.find((l) => l.message === 'export-hap: unexposed device')
    expect(line?.tags['deviceId']).toBe(615)
    expect(line?.meta).toMatchObject({ caller: 'cap unexposeDevice', pairing: 'kept' })
  })

  it('an explicit forgetPairing wipes it, naming the caller and the paired count', async () => {
    const { addon, inst, uuid } = addonWith('616')
    seedPairing(uuid)

    await addon
      .provider()
      .unexposeDevice({ instanceId: BRIDGE, deviceId: '616', forgetPairing: true })

    expect(stored(uuid)).toEqual([false, false, false])
    expect(inst.exposure.keptPairings).toEqual([])
    const warn = logger.lines.find((l) => l.level === 'warn')
    expect(warn?.tags['deviceId']).toBe(616)
    expect(warn?.meta).toMatchObject({
      pairedClients: 2,
      reason: 'unexpose device 616 by cap unexposeDevice',
    })
  })
})

describe('a kept pairing is still reachable by the bridge-wide recovery', () => {
  it('a bridge delete after an unexpose wipes the unexposed device pairing', async () => {
    const { addon, inst, uuid } = addonWith('617')
    seedPairing(uuid)
    await addon.provider().unexposeDevice({ instanceId: BRIDGE, deviceId: '617' })
    // Nothing is exposed any more: only the kept list names this accessory.
    expect(inst.exposed.size).toBe(0)
    expect(inst.pairingUuids()).toContain(uuid)

    await addon.remove(BRIDGE)

    expect(stored(uuid)).toEqual([false, false, false])
  })
})

describe('a settings refresh', () => {
  it('wipes the pairing only when the device moves on or off the bridge', () => {
    expect(refreshWipesPairing(false, true)).toBe(true)
    expect(refreshWipesPairing(true, false)).toBe(true)
    expect(refreshWipesPairing(true, true)).toBe(false)
    expect(refreshWipesPairing(false, false)).toBe(false)
  })
})

describe('clearPairingFiles', () => {
  it('stays quiet when the wiped accessory held no paired controller', () => {
    const returned = clearPairingFiles('never-paired-uuid', logger, 'test')
    expect(returned).toBe(0)
    expect(logger.lines.filter((l) => l.level === 'warn')).toEqual([])
  })

  it('warns with the count when it removes a non-empty pairedClients set', () => {
    seedPairing('paired-uuid')
    const returned = clearPairingFiles('paired-uuid', logger, 'bridge removed')
    expect(returned).toBe(2)
    expect(logger.lines.filter((l) => l.level === 'warn')).toHaveLength(1)
  })
})
