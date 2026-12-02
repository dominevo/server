/**
 * A plain unexpose keeps a device's HomeKit pairing (planning#873), so a device DELETED from the
 * hub must take it with it through the `device-removal-hook` (D865).
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createHapRemovalHook } from '../device-removal-hook.js'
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

describe('export-hap device-removal-hook', () => {
  it('wipes the pairing of a deleted, unexposed device on every bridge', async () => {
    const home = bridgeOf('hap-home', {
      name: 'HomeKit exposure',
      devices: [],
      actions: [],
      keptPairings: [{ deviceId: '700', mapperKind: 'camera' }],
    })
    const guest = bridgeOf('hap-guest')
    const homeUuid = home.accessoryUuidOf('camera', 700)
    const guestUuid = guest.accessoryUuidOf('camera', 700)
    const otherUuid = home.accessoryUuidOf('camera', 701)
    seedPairing(homeUuid)
    seedPairing(guestUuid)
    seedPairing(otherUuid)
    const forgotten: number[] = []
    const hook = createHapRemovalHook({
      logger,
      bridges: () => [home, guest],
      forgetKept: async (_inst, deviceId) => {
        forgotten.push(deviceId)
      },
    })

    const result = await hook.onDeviceRemoved(removal(700))

    expect(stored(homeUuid)).toEqual([false, false, false])
    expect(stored(guestUuid)).toEqual([false, false, false])
    expect(stored(otherUuid)).toEqual([true, true, true])
    expect(result.counts).toEqual({ 'pairing-stores': 2, 'paired-controllers': 4 })
    expect(forgotten).toEqual([700, 700])
    const warn = logger.lines.find((l) => l.level === 'warn')
    expect(warn?.tags['deviceId']).toBe(700)
    expect(warn?.meta).toMatchObject({ reason: 'device removed', pairedClients: 2 })
  })

  it('is idempotent: a device with nothing left answers zero', async () => {
    const hook = createHapRemovalHook({
      logger,
      bridges: () => [bridgeOf('hap-home')],
      forgetKept: async () => {},
    })
    const result = await hook.onDeviceRemoved(removal(702))
    expect(result.counts).toEqual({ 'pairing-stores': 0, 'paired-controllers': 0 })
  })
})
