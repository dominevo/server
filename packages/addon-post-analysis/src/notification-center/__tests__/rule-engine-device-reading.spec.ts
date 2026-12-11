/**
 * The `deviceReading` gate — "only fire while a device's NUMBER compares true"
 * (planning#1145 slice 6). Like `deviceState` it fails CLOSED in every way that
 * means "I could not read it": a gate that fired on a missing rain rate would
 * read as 0 mm/h and the operator would believe the rule is suppressed.
 */
import type { NcDeviceReadingCondition, NcRule } from '@dominevo/types'
import { NcRuleInputSchema, NcRuleSchema } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { NcDeviceReadingCache } from '../device-reading-cache.js'
import { MAX_AGE_MS } from '../device-state-cache.js'
import { evaluateRule, type NcRuleSubject } from '../rule-engine.js'

const STATION = 9
const T0 = 1_800_000_000_000
const RAIN: NcDeviceReadingCondition = {
  deviceId: STATION,
  cap: 'weather-station',
  fieldPath: 'rainRate',
  operator: 'gt',
  value: 0.2,
}

function ruleWith(conditions: Record<string, unknown>): NcRule {
  const input = NcRuleInputSchema.parse({
    name: 'rain gated',
    delivery: 'immediate',
    targets: [{ targetId: 't1' }],
    conditions,
  })
  return NcRuleSchema.parse({
    ...input,
    id: 'r1',
    createdBy: 'admin',
    createdAt: 0,
    updatedAt: 0,
    disabledTargetIds: [],
  })
}

function subject(): NcRuleSubject {
  return {
    kind: 'object-event',
    recordId: 'ev-1',
    deviceId: 101,
    timestamp: T0,
    classNames: ['person'],
    zones: [],
  }
}

const slices = (rainRate: unknown, lastFetchedAt = T0) => ({
  'weather-station': { rainRate, lastFetchedAt },
})

function cacheWith(clock: { now: number }, read: () => Promise<Record<string, unknown> | null>) {
  return new NcDeviceReadingCache({
    logger: makeSilentLogger(),
    readSlices: read,
    now: () => clock.now,
  })
}

describe('deviceReading gate in evaluateRule', () => {
  const rule = ruleWith({ deviceReading: RAIN })

  it('fails closed with no lookup wired', () => {
    expect(evaluateRule(rule, subject())).toEqual({
      matched: false,
      failedCondition: 'deviceReading',
    })
  })

  it('fails closed on null (unreadable) and on false, passes on true', () => {
    const at = (answer: boolean | null) =>
      evaluateRule(rule, subject(), undefined, undefined, undefined, { readings: () => answer })
    expect(at(null)).toEqual({ matched: false, failedCondition: 'deviceReading' })
    expect(at(false)).toEqual({ matched: false, failedCondition: 'deviceReading' })
    expect(at(true).matched).toBe(true)
  })

  it('composes with the deviceState gate: both must pass', () => {
    const both = ruleWith({
      deviceState: { deviceId: 42, states: ['armed_away'] },
      deviceReading: RAIN,
    })
    const armed = () => ['armed_away'] as const
    const wet = { readings: () => true }
    expect(evaluateRule(both, subject(), armed, undefined, undefined, wet).matched).toBe(true)
    expect(
      evaluateRule(both, subject(), () => ['disarmed'], undefined, undefined, wet).failedCondition,
    ).toBe('deviceState')
    expect(
      evaluateRule(both, subject(), armed, undefined, undefined, { readings: () => false })
        .failedCondition,
    ).toBe('deviceReading')
  })
})

describe('NcDeviceReadingCache feeding the gate', () => {
  it('a COLD cache is unreadable, never dry', () => {
    const cache = cacheWith({ now: T0 }, async () => slices(1))
    expect(cache.gateOf(RAIN)).toBeNull()
  })

  it('answers from the refreshed slice; 0 is a dry reading, a null field is unreadable', async () => {
    const clock = { now: T0 }
    let rate: unknown = 1.2
    const cache = cacheWith(clock, async () => slices(rate))
    cache.setWatched([STATION])
    await cache.refresh()
    expect(cache.gateOf(RAIN)).toBe(true)
    rate = 0
    await cache.refresh()
    expect(cache.gateOf(RAIN)).toBe(false)
    rate = null
    await cache.refresh()
    expect(cache.gateOf(RAIN)).toBeNull()
  })

  it('a FAILED read keeps the previous slice until it ages out', async () => {
    const clock = { now: T0 }
    let answer: Record<string, unknown> | null = slices(1.2)
    const cache = cacheWith(clock, async () => answer)
    cache.setWatched([STATION])
    await cache.refresh()
    answer = null
    clock.now = T0 + 60_000
    await cache.refresh()
    expect(cache.gateOf(RAIN)).toBe(true)
    clock.now = T0 + MAX_AGE_MS + 1
    expect(cache.gateOf(RAIN)).toBeNull()
  })

  it('a station that stopped reporting is unreadable even though the cache is warm', async () => {
    const clock = { now: T0 }
    const cache = cacheWith(clock, async () => slices(1.2, T0 - 20 * 60_000))
    cache.setWatched([STATION])
    await cache.refresh()
    expect(cache.gateOf(RAIN)).toBeNull()
  })

  it('a thrown read never throws out of refresh', async () => {
    const read = vi.fn(async () => {
      throw new Error('boom')
    })
    const cache = cacheWith({ now: T0 }, read)
    cache.setWatched([STATION])
    await expect(cache.refresh()).resolves.toBeUndefined()
    expect(cache.gateOf(RAIN)).toBeNull()
  })
})
