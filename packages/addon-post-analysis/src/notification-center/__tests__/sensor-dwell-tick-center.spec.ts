/**
 * planning#1145 — the sensor dwell's reconcile rides the rule-reload tick, and a step
 * before it that throws must not skip it: a skipped tick is a dwell notice that never leaves.
 * Through the real centre, so the production tick order is what is under test.
 */
import { DeviceType, NcRuleInputSchema } from '@dominevo/types'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NotificationCenter } from '../index.js'
import { NcTextCatalogStore } from '../text-catalog-store.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort } from './support/nc-test-deps.js'

const DOOR = 41

describe('the sensor dwell tick', () => {
  const centers: NotificationCenter[] = []
  afterEach(async () => {
    vi.restoreAllMocks()
    await Promise.all(centers.map((center) => center.stop()))
  })

  it('still runs when an earlier step of the reload tick throws', async () => {
    const world = makeNcRecords()
    const reads: number[] = []
    const center = new NotificationCenter({
      deviceSettings: makeFakeDeviceSettings(),
      records: world.records,
      logger: makeSilentLogger(),
      pruneWindows: ncPruneWindowsPort(),
      dispatcher: {
        listTargets: async () => [],
        send: async () => ({ success: true }),
        getMediaForOwner: async () => [],
        getDeviceName: async () => 'Porta',
      },
      listObjectEventsSince: async () => [],
      listRecentTracks: async () => [],
      listDeviceIdentities: async () => [
        { deviceId: DOOR, type: DeviceType.Sensor, name: 'Porta', isCamera: false },
      ],
      readSensorSlices: async (deviceId) => {
        reads.push(deviceId)
        return { contact: { entryOpen: true, lastChangedAt: Date.now() } }
      },
      drainIntervalMs: 3_600_000,
      ruleReloadIntervalMs: 40,
    })
    centers.push(center)
    await center.start({ evaluation: true })
    await center.buildProvider().createRule({
      caller: { userId: 'admin', isAdmin: true },
      rule: NcRuleInputSchema.parse({
        name: 'Porta aperta',
        delivery: 'device-event',
        conditions: {
          sensorKinds: ['contact'],
          devices: [DOOR],
          sensorDwell: { state: 'raised', afterSec: 600 },
        },
        targets: [{ targetId: 'target-1' }],
      }),
    })
    // A step of the tick that runs BEFORE the dwell's reconcile now throws, every tick.
    vi.spyOn(NcTextCatalogStore.prototype, 'load').mockRejectedValue(new Error('texts unreadable'))
    // Let a tick already in flight finish, then count only what the failing ticks do.
    await new Promise<void>((resolve) => setTimeout(resolve, 250))
    reads.length = 0
    await new Promise<void>((resolve) => setTimeout(resolve, 250))
    expect(reads.length).toBeGreaterThan(0)
  })
})
