import { describe, expect, it } from 'vitest'
import {
  type NcDeviceReadingCondition,
  NcConditionsSchema,
} from '../../capabilities/notification-rules.cap.js'
import { NC_READING_STALE_MS, readingGateOf, readingValueOf } from '../device-reading-gate.js'

const NOW = 1_000_000_000
const rain = (over: Partial<NcDeviceReadingCondition> = {}): NcDeviceReadingCondition => ({
  deviceId: 7,
  cap: 'weather-station',
  fieldPath: 'rainRate',
  operator: 'gt',
  value: 0.2,
  ...over,
})
const slices = (rainRate: unknown, lastFetchedAt: number = NOW - 1000) => ({
  'weather-station': { rainRate, lastFetchedAt },
})

describe('readingGateOf (planning#1145)', () => {
  it('compares a fresh numeric field', () => {
    expect(readingGateOf(rain(), slices(1.5), NOW)).toBe(true)
    expect(readingGateOf(rain(), slices(0.1), NOW)).toBe(false)
  })

  it('reads 0 as a real dry reading, not as unreadable', () => {
    expect(readingGateOf(rain(), slices(0), NOW)).toBe(false)
    expect(readingGateOf(rain({ operator: 'lte', value: 0 }), slices(0), NOW)).toBe(true)
  })

  it('is null, never 0, for a missing, null or non-numeric field', () => {
    expect(readingGateOf(rain({ operator: 'lte', value: 0 }), slices(null), NOW)).toBeNull()
    expect(readingGateOf(rain({ operator: 'lte', value: 0 }), slices(undefined), NOW)).toBeNull()
    expect(readingGateOf(rain(), slices('1.5'), NOW)).toBeNull()
    expect(readingGateOf(rain(), slices(Number.NaN), NOW)).toBeNull()
  })

  it('is null for a missing cap slice or a failed read', () => {
    expect(readingGateOf(rain(), {}, NOW)).toBeNull()
    expect(readingGateOf(rain(), { 'weather-station': 'x' }, NOW)).toBeNull()
    expect(readingGateOf(rain(), null, NOW)).toBeNull()
    expect(readingGateOf(rain(), undefined, NOW)).toBeNull()
  })

  it('is null when the slice is older than the stale window, valid at the edge', () => {
    expect(readingGateOf(rain(), slices(1.5, NOW - NC_READING_STALE_MS - 1), NOW)).toBeNull()
    expect(readingGateOf(rain(), slices(1.5, NOW - NC_READING_STALE_MS), NOW)).toBe(true)
  })

  it('judges the value of a slice whose cap carries no lastFetchedAt key at all', () => {
    expect(readingGateOf(rain(), { 'weather-station': { rainRate: 3 } }, NOW)).toBe(true)
    expect(readingGateOf(rain(), { 'weather-station': { rainRate: 0.1 } }, NOW)).toBe(false)
  })

  it('is null when lastFetchedAt is present but not a positive finite number (D393)', () => {
    for (const stamp of [0, null, Number.NaN, 'now'])
      expect(
        readingGateOf(rain(), { 'weather-station': { rainRate: 3, lastFetchedAt: stamp } }, NOW),
      ).toBeNull()
  })

  it('judges every operator', () => {
    const at = (operator: NcDeviceReadingCondition['operator'], value: number | [number, number]) =>
      readingGateOf(rain({ operator, value }), slices(5), NOW)
    expect(at('gt', 5)).toBe(false)
    expect(at('gte', 5)).toBe(true)
    expect(at('lt', 5)).toBe(false)
    expect(at('lte', 5)).toBe(true)
    expect(at('between', [1, 5])).toBe(true)
    expect(at('between', [6, 9])).toBe(false)
    expect(at('outside', [6, 9])).toBe(true)
    expect(at('outside', [1, 5])).toBe(false)
  })

  it('follows a dotted field path', () => {
    const nested = { 'weather-station': { rain: { rate: 3 }, lastFetchedAt: NOW } }
    expect(readingGateOf(rain({ fieldPath: 'rain.rate' }), nested, NOW)).toBe(true)
    expect(readingGateOf(rain({ fieldPath: 'rain.nope' }), nested, NOW)).toBeNull()
  })
})

describe('NcConditionsSchema.deviceReading', () => {
  it('round-trips a threshold and a range, and keeps deviceState beside it', () => {
    const parsed = NcConditionsSchema.parse({
      deviceState: { deviceId: 1, states: ['armed_away'] },
      deviceReading: rain({ unit: 'mm/h' }),
    })
    expect(parsed.deviceReading?.fieldPath).toBe('rainRate')
    expect(parsed.deviceState?.states).toEqual(['armed_away'])
    expect(
      NcConditionsSchema.safeParse({ deviceReading: rain({ operator: 'between', value: [1, 2] }) })
        .success,
    ).toBe(true)
  })

  it('refuses equality, and a value of the wrong shape for the operator', () => {
    expect(
      NcConditionsSchema.safeParse({ deviceReading: { ...rain(), operator: 'eq' } }).success,
    ).toBe(false)
    expect(
      NcConditionsSchema.safeParse({ deviceReading: rain({ operator: 'between' }) }).success,
    ).toBe(false)
    expect(NcConditionsSchema.safeParse({ deviceReading: rain({ value: [1, 2] }) }).success).toBe(
      false,
    )
  })
})

describe('readingValueOf (the number behind the verdict)', () => {
  it('returns the number under the same freshness rule as the gate', () => {
    expect(readingValueOf(rain(), slices(1.5), NOW)).toBe(1.5)
    expect(readingValueOf(rain(), slices(1.5, NOW - NC_READING_STALE_MS - 1), NOW)).toBeNull()
    expect(readingValueOf(rain(), null, NOW)).toBeNull()
    expect(readingValueOf(rain(), {}, NOW)).toBeNull()
  })
})
