/**
 * A plain unexpose keeps a device's HomeKit pairing (planning#873), so a device DELETED from the
 * hub must take it with it through the `device-removal-hook` (D865), on every PERSISTED bridge:
 * running or not.
 */
import { beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { createHapRemovalHook, moveExposureRecord } from '../device-removal-hook.js'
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
      moveExposure: async () => ({ body: EMPTY, merged: false }),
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
      moveExposure: async () => ({ body: EMPTY, merged: false }),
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
      moveExposure: async () => ({ body: EMPTY, merged: false }),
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
      moveExposure: async () => ({ body: EMPTY, merged: false }),
    })
    expect(await hook.describeDeviceUse?.({ deviceId: 700 })).toEqual({
      read: 'failed',
      error: 'records unreadable',
      references: [],
    })
  })

  describe('repointDeviceReferences', () => {
    const exposing = (ids: readonly string[]): HapBridgeExportsBody => ({
      ...EMPTY,
      devices: ids.map((deviceId) => ({
        deviceId,
        displayName: `Cam ${deviceId}`,
        mapperKind: 'camera' as const,
      })),
    })

    it('moveExposureRecord renames the entry, merges onto an exposed target, ignores strangers', () => {
      expect(
        moveExposureRecord(exposing(['700']), 700, 800)?.body.devices.map((d) => d.deviceId),
      ).toEqual(['800'])
      const merged = moveExposureRecord(exposing(['700', '800']), 700, 800)
      expect(merged?.merged).toBe(true)
      expect(merged?.body.devices.map((d) => d.deviceId)).toEqual(['800'])
      expect(moveExposureRecord(exposing(['701']), 700, 800)).toBeNull()
    })

    it('a dry run moves nothing; a real run moves the exposure and wipes the old pairing', async () => {
      const home = bridgeOf('hap-repoint')
      const uuid = home.accessoryUuidOf('camera', 710)
      seedPairing(uuid)
      const moved: string[] = []
      const hook = createHapRemovalHook({
        logger,
        exposures: async () => new Map([['hap-repoint', exposing(['710'])]]),
        forgetDevice: async () => {},
        moveExposure: async (bridgeId, from, to) => {
          moved.push(`${bridgeId}:${from}->${to}`)
          return { body: EMPTY, merged: false }
        },
      })
      const dry = await hook.repointDeviceReferences({
        fromDeviceId: 710,
        toDeviceId: 810,
        dryRun: true,
      })
      expect(dry.references.map((r) => r.outcome)).toEqual(['would-repoint'])
      expect(moved).toEqual([])
      expect(stored(uuid)).toEqual([true, true, true])

      const real = await hook.repointDeviceReferences({
        fromDeviceId: 710,
        toDeviceId: 810,
        dryRun: false,
      })
      expect(real.references.map((r) => r.outcome)).toEqual(['repointed'])
      expect(moved).toEqual(['hap-repoint:710->810'])
      expect(stored(uuid)).toEqual([false, false, false])
    })

    it('a bridge that cannot move the exposure is cannot-repoint, with the reason', async () => {
      const hook = createHapRemovalHook({
        logger,
        exposures: async () => new Map([['hap-repoint', exposing(['711'])]]),
        forgetDevice: async () => {},
        moveExposure: async () => {
          throw new Error('record locked')
        },
      })
      const out = await hook.repointDeviceReferences({
        fromDeviceId: 711,
        toDeviceId: 811,
        dryRun: false,
      })
      expect(out.references.map((r) => [r.outcome, r.detail])).toEqual([
        ['cannot-repoint', 'record locked'],
      ])
    })

    it('a selection moves only the bridges it names, recorded under the id the device had', async () => {
      const moved: string[] = []
      const hook = createHapRemovalHook({
        logger,
        exposures: async () =>
          new Map([
            ['hap-one', exposing(['720'])],
            ['hap-two', exposing(['720'])],
          ]),
        forgetDevice: async () => {},
        moveExposure: async (bridgeId, from, to) => {
          moved.push(`${bridgeId}:${from}->${to}`)
          return { body: EMPTY, merged: false }
        },
      })
      const out = await hook.repointDeviceReferences({
        fromDeviceId: 720,
        toDeviceId: 820,
        dryRun: false,
        only: {
          refs: [{ owner: 'export-hap', kind: 'export', refId: 'hap-one:620' }],
          recordedFor: 620,
        },
      })
      expect(moved).toEqual(['hap-one:720->820'])
      expect(out.references.map((r) => r.refId)).toEqual(['hap-one:720'])
      expect(out.selected).toBe(true)
    })
  })
})
