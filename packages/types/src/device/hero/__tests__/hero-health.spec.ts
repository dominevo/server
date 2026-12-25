/**
 * What is wrong with a device, stated by the hero (planning#1422): the faults its provider
 * reports and since when it is offline. A fault nobody read and a time nobody knows are absent:
 * never "no fault", never a made-up moment (D315, D393).
 */
import { describe, expect, it } from 'vitest'
import { DeviceType } from '../../device-type.js'
import { build, NOW } from './hero-test-kit.js'

const fault = (extra: object = {}) => ({
  error: {
    active: true,
    code: 'E12',
    label: 'Brush blocked',
    severity: 'error',
    since: NOW - 60_000,
    lastFetchedAt: NOW,
    ...extra,
  },
})
const faultsOf = (slices: Record<string, unknown>, online = true) =>
  build(DeviceType.Vacuum, ['error'], slices, [], online).faults

describe('the faults of a device', () => {
  it('the principal fault carries its code, words, severity and since when', () => {
    expect(faultsOf(fault())).toEqual([
      {
        code: 'E12',
        label: { en: 'Brush blocked', it: 'Brush blocked' },
        severity: 'error',
        since: NOW - 60_000,
      },
    ])
  })
  it('a device that raises several lists them all; the start is the principal one alone', () => {
    const faults = faultsOf(
      fault({
        faults: [
          { code: 'E12', label: 'Brush blocked', severity: 'error' },
          { code: 'W3', label: '', severity: 'warning' },
        ],
      }),
    )
    expect(faults?.map((f) => [f.label.en, f.severity])).toEqual([
      ['Brush blocked', 'error'],
      ['W3', 'warning'],
    ])
    expect(faults?.map((f) => 'since' in f)).toEqual([true, false])
  })
  it('a start that is not known, zero or in the future is absent', () => {
    for (const since of [null, 0, NOW + 1]) {
      expect(faultsOf(fault({ since }))?.[0]).not.toHaveProperty('since')
    }
  })
  it('a fault with no words reads its code, and with neither says there is a fault', () => {
    expect(faultsOf(fault({ label: null }))?.[0]?.label.en).toBe('E12')
    const bare = faultsOf(fault({ label: null, code: null }))?.[0]
    expect(bare?.code).toBeNull()
    expect(bare?.label).toEqual({ en: 'Fault', it: 'Guasto' })
  })
  it('a keyed label is read from the catalog', () => {
    const keyed = {
      code: 'x',
      label: 'Unreachable',
      labelKey: 'vocab:fault.velux.unreachable',
      severity: 'error',
    }
    const label = faultsOf(fault({ faults: [keyed] }))?.[0]?.label
    expect(label?.it).not.toBe(label?.en)
  })
  it('answered none is an empty list; not read yet, not answered and not bound are absent', () => {
    expect(faultsOf(fault({ active: false }))).toEqual([])
    expect(faultsOf(fault({ active: null }))).toBeUndefined()
    expect(faultsOf({})).toBeUndefined()
    expect(build(DeviceType.Vacuum, []).faults).toBeUndefined()
  })
})

describe('since when a device is offline', () => {
  const since = (status: object, online = false) =>
    build(DeviceType.Vacuum, ['device-status'], { 'device-status': status }, [], online)
      .offlineSince
  it('is the last transition the hub recorded', () => {
    expect(since({ online: false, lastChangedAt: NOW - 5_000 })).toBe(NOW - 5_000)
  })
  it('is absent while the device is online', () => {
    expect(since({ online: true, lastChangedAt: NOW - 5_000 }, true)).toBeUndefined()
  })
  it('is absent when the status is a placeholder, disagrees or holds no real time', () => {
    expect(since({ online: false, lastChangedAt: NOW - 5_000, unknown: true })).toBeUndefined()
    // The registry says offline, the slice still says online: its time is the last time it came UP.
    expect(since({ online: true, lastChangedAt: NOW - 5_000 })).toBeUndefined()
    expect(since({ online: false, lastChangedAt: 0 })).toBeUndefined()
    expect(since({ online: false, lastChangedAt: NOW + 1 })).toBeUndefined()
    expect(build(DeviceType.Vacuum, [], {}, [], false).offlineSince).toBeUndefined()
  })
})
