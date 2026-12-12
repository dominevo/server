import { describe, expect, it, vi } from 'vitest'
import { mergeSilentLogger } from '../../../pipeline-analytics/__tests__/test-helpers.js'
import { makeNcRecords } from '../../__tests__/support/nc-test-deps.js'
import { ncRecordKinds } from '../../record-kinds.js'
import type { NcDeviceReportRuleInput } from '../device-report-rule.js'
import { NcDeviceReportStore } from '../device-report-store.js'

function input(deviceId: number, name: string): NcDeviceReportRuleInput {
  return {
    name,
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
  }
}

describe('NcDeviceReportStore.disableForDevice', () => {
  it('disables only the enabled rules of that device and logs each with the device tag', async () => {
    const warn = vi.fn()
    const world = makeNcRecords()
    let seq = 0
    const store = new NcDeviceReportStore({
      kind: world.records.kind(ncRecordKinds['device-report-rules']),
      logger: mergeSilentLogger({ warn }),
      newId: () => `r${(seq += 1)}`,
    })
    const a = await store.create(input(5, 'A'), 'u')
    const b = await store.create(input(5, 'B'), 'u')
    await store.setEnabled(b.id, false)
    const c = await store.create(input(6, 'C'), 'u')

    expect(await store.disableForDevice(5)).toEqual([a.id])
    expect(store.get(a.id)?.enabled).toBe(false)
    expect(store.get(c.id)?.enabled).toBe(true)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith(
      expect.any(String),
      expect.objectContaining({ tags: { deviceId: 5 } }),
    )
    // Idempotent: a second pass finds nothing enabled.
    expect(await store.disableForDevice(5)).toEqual([])
  })
})
