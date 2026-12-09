/**
 * A plain unexpose keeps a device's HomeKit pairing (planning#873), so a device DELETED from the
 * hub must take it with it through the `device-removal-hook` (D865), on every PERSISTED bridge:
 * running or not.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createHapRemovalHook } from '../device-removal-hook.js'
import type { HapBridgeExportsBody } from '../hap-export-records.js'
import {
  bridgeOf,
  RecordingLogger,
  seedPairing,
  stored,
  useTempHapStorage,
} from './hap-pairing-fixture.js'

const logger = new RecordingLogger()

beforeAll(useTempHapStorage)
beforeEach(() => {
  logger.lines.length = 0
})

function removal(deviceId: number) {
  return { deviceId, deletedAt: 1, providerAddonId: 'any' }
}

const EMPTY: HapBridgeExportsBody = { name: 'HomeKit exposure', devices: [], actions: [] }

describe('export-hap device-removal-hook', () => {
  it('wipes the pairing of a deleted device on every persisted bridge, disabled ones included', async () => {
    const home = bridgeOf('hap-home')
    const disabled = bridgeOf('hap-disabled')
    const homeUuid = home.accessoryUuidOf('camera', 700)
    const disabledUuid = disabled.accessoryUuidOf('generic', 700)
    const otherUuid = home.accessoryUuidOf('camera', 701)
    seedPairing(homeUuid)
    seedPairing(disabledUuid)
    seedPairing(otherUuid)
    const forgotten: string[] = []
    const hook = createHapRemovalHook({
      logger,
      exposures: async () =>
        new Map([
          ['hap-home', EMPTY],
          ['hap-disabled', EMPTY],
        ]),
      forgetDevice: async (bridgeId, deviceId) => {
        forgotten.push(`${bridgeId}:${deviceId}`)
      },
    })

    const result = await hook.onDeviceRemoved(removal(700))

    expect(stored(homeUuid)).toEqual([false, false, false])
    expect(stored(disabledUuid)).toEqual([false, false, false])
    expect(stored(otherUuid)).toEqual([true, true, true])
    expect(result.counts).toEqual({ 'pairing-stores': 2, 'paired-controllers': 4 })
    expect(forgotten).toEqual(['hap-home:700', 'hap-disabled:700'])
    const warn = logger.lines.find((l) => l.level === 'warn')
    expect(warn?.tags['deviceId']).toBe(700)
    expect(warn?.meta).toMatchObject({ reason: 'device removed', pairedClients: 2 })
  })

  it('is idempotent: a device with nothing left answers zero', async () => {
    const hook = createHapRemovalHook({
      logger,
      exposures: async () => new Map([['hap-home', EMPTY]]),
      forgetDevice: async () => {},
    })
    const result = await hook.onDeviceRemoved(removal(702))
    expect(result.counts).toEqual({ 'pairing-stores': 0, 'paired-controllers': 0 })
  })

  it('describeDeviceUse names the bridges that expose the device and the pairing a plain unexpose kept', async () => {
    const hook = createHapRemovalHook({
      logger,
      exposures: async () =>
        new Map([
          [
            'hap-home',
            {
              ...EMPTY,
              devices: [{ deviceId: '700', displayName: 'Garage', mapperKind: 'camera' }],
            },
          ],
          [
            'hap-guest',
            {
              ...EMPTY,
              devices: [{ deviceId: '701', displayName: 'Yard', mapperKind: 'camera' }],
              keptPairings: [{ deviceId: '700', mapperKind: 'camera' }],
            },
          ],
        ]),
      forgetDevice: async () => {},
    })
    const use = await hook.describeDeviceUse?.({ deviceId: 700 })
    expect(use?.read).toBe('ok')
    expect(use?.references.map((r) => [r.kind, r.refId, r.effect])).toEqual([
      ['export', 'hap-home:700', 'deleted-with-device'],
      ['export', 'hap-guest:700:pairing', 'deleted-with-device'],
    ])
  })

  it('describeDeviceUse is failed, not empty, when the exposures cannot be read', async () => {
    const hook = createHapRemovalHook({
      logger,
      exposures: async () => {
        throw new Error('records unreadable')
      },
      forgetDevice: async () => {},
    })
    expect(await hook.describeDeviceUse?.({ deviceId: 700 })).toEqual({
      read: 'failed',
      error: 'records unreadable',
      references: [],
    })
  })
})
