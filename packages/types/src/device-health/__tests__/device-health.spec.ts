import { describe, expect, it } from 'vitest'
import { consumableVerdict } from '../consumable-reading.js'
import {
  DEVICE_LIVENESS_HOLDOFF_MS,
  deviceLivenessVerdict,
  isAccessoryParent,
} from '../device-liveness.js'

const NOW = 1_800_000_000_000

describe('consumableVerdict — one answer for every form of item', () => {
  it('judges a wear part at the threshold asked for', () => {
    const item = { key: 'filter', level: 18 }
    expect(consumableVerdict({ item, thresholdPercent: 15 })).toBe('normal')
    expect(consumableVerdict({ item, thresholdPercent: 20 })).toBe('low')
  })

  it('honours the provider over a healthy level', () => {
    expect(
      consumableVerdict({
        item: { key: 'filter', kind: 'wear', level: 90, status: 'replace' },
        thresholdPercent: 15,
      }),
    ).toBe('low')
  })

  it('does not move a supply or a waste item with the wear threshold', () => {
    const tank = { key: 'clean_water', kind: 'supply', level: 60, status: 'ok' }
    expect(consumableVerdict({ item: tank, thresholdPercent: 99 })).toBe('normal')
    const bin = { key: 'dust_bag', kind: 'waste', level: null, status: 'full' }
    expect(consumableVerdict({ item: bin, thresholdPercent: 1 })).toBe('full')
  })

  it('says null for an item that told nothing', () => {
    for (const kind of [undefined, 'wear', 'supply', 'waste']) {
      expect(
        consumableVerdict({
          item: { key: 'x', kind, level: null, status: null },
          thresholdPercent: 15,
        }),
      ).toBeNull()
    }
  })

  it('keeps an open episode low inside the hysteresis', () => {
    const item = { key: 'filter', level: 17 }
    expect(consumableVerdict({ item, thresholdPercent: 15, previous: 'low' })).toBe('low')
  })
})

describe('deviceLivenessVerdict', () => {
  it('never calls an unknown or missing reading offline', () => {
    expect(deviceLivenessVerdict(null, NOW)).toBeNull()
    expect(
      deviceLivenessVerdict({ online: false, lastChangedAt: 0, unknown: true }, NOW),
    ).toBeNull()
  })

  it('takes no assumed online for a fact', () => {
    const assumed = { online: true, lastChangedAt: 0, presumed: true }
    expect(deviceLivenessVerdict(assumed, NOW)).toBeNull()
    expect(deviceLivenessVerdict({ online: true, lastChangedAt: 0 }, NOW)).toBe('online')
  })

  it('calls an outage offline only once it has held', () => {
    const at = (age: number) => ({ online: false, lastChangedAt: NOW - age })
    expect(deviceLivenessVerdict(at(DEVICE_LIVENESS_HOLDOFF_MS - 1), NOW)).toBe('online')
    expect(deviceLivenessVerdict(at(DEVICE_LIVENESS_HOLDOFF_MS), NOW)).toBe('offline')
  })

  it('reads an absent parent as a device of its own', () => {
    expect([undefined, null, 4].map((id) => isAccessoryParent(id))).toEqual([false, false, true])
  })
})
