/**
 * The device-removal hook (`removeDeviceData`, driven by the tombstone, D865)
 * switches off the device-report rules of the removed device — never deletes
 * them — and leaves other devices' rules running (planning#1138).
 */
import type { InMemoryRecords } from '@dominevo/types'
import { afterEach, describe, expect, it } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import type { NcDeviceReportRuleInput } from '../device-report/device-report-rule.js'
import { NotificationCenter } from '../index.js'
import { makeFakeDeviceSettings } from './fake-device-settings.js'
import { makeNcRecords, ncPruneWindowsPort } from './support/nc-test-deps.js'

const centers: NotificationCenter[] = []
afterEach(async () => {
  await Promise.all(centers.map((center) => center.stop()))
  centers.length = 0
})

async function startCenter(world: InMemoryRecords): Promise<NotificationCenter> {
  const center = new NotificationCenter({
    deviceSettings: makeFakeDeviceSettings(),
    records: world.records,
    logger: makeSilentLogger(),
    pruneWindows: ncPruneWindowsPort(),
    dispatcher: {
      listTargets: async () => [],
      send: async () => ({ success: true }),
      getMediaForOwner: async () => [],
      getDeviceName: async () => 'Inverter',
    },
    listObjectEventsSince: async () => [],
    listRecentTracks: async () => [],
    listDeviceIdentities: async () => [],
    drainIntervalMs: 3_600_000,
    ruleReloadIntervalMs: 3_600_000,
  })
  centers.push(center)
  await center.start({ evaluation: true })
  return center
}

const input = (deviceId: number): NcDeviceReportRuleInput => ({
  name: `Energy ${String(deviceId)}`,
  enabled: true,
  schedule: {
    windows: [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 1260, endMinute: 1265 }],
    timezone: 'Europe/Berlin',
  },
  deviceId,
  cap: 'energy-system',
  preset: 'energy-summary',
  windowHours: 24,
  attachChart: true,
  targets: [{ targetId: 'phone' }],
  priority: 3,
})

describe('removeDeviceData and device-report rules', () => {
  it('disables the removed device’s rules, keeps them, and leaves other devices alone', async () => {
    const center = await startCenter(makeNcRecords())
    const store = center.deviceReportStore
    const gone = await store.create(input(42), 'u')
    const kept = await store.create(input(43), 'u')

    const removed = await center.removeDeviceData(42)

    expect(removed['device-report-rules-disabled']).toBe(1)
    expect(store.get(gone.id)?.enabled).toBe(false)
    expect(store.get(kept.id)?.enabled).toBe(true)
  })

  it('answers no counter when the device had no report rule', async () => {
    const center = await startCenter(makeNcRecords())
    expect(await center.removeDeviceData(99)).not.toHaveProperty('device-report-rules-disabled')
  })
})
