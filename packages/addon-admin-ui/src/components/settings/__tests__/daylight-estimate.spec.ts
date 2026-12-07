import { describe, expect, it } from 'vitest'
import { estimateSwitchTimes, replaySwitches, type HistorySample } from '../daylight-estimate'

const RULE = { darkBelow: 20, hysteresis: 10, minDwellMin: 0 }

/** A local-time instant: the module groups by the viewer's local day. */
const at = (day: number, h: number, m = 0): number => new Date(2026, 0, day, h, m).getTime()
const s = (t: number, value: number): HistorySample => ({ t, value })

/** One ordinary day: dark at 05:00, bright from `rise`, dark again at `set`. */
function ordinaryDay(
  day: number,
  rise: readonly [number, number] = [7, 40],
  set: readonly [number, number] = [17, 5],
): HistorySample[] {
  return [
    s(at(day, 5), 2),
    s(at(day, rise[0], rise[1]), 80),
    s(at(day, 12), 500),
    s(at(day, set[0], set[1]), 5),
    s(at(day, 22), 0),
  ]
}

describe('replaySwitches', () => {
  it('the first reading sets the phase and is not a switch', () => {
    expect(replaySwitches([s(at(1, 1), 500)], RULE)).toEqual([])
  })

  it('crosses at darkBelow downwards and at darkBelow + hysteresis upwards', () => {
    const out = replaySwitches(
      [s(at(1, 1), 100), s(at(1, 2), 19.9), s(at(1, 3), 29.9), s(at(1, 4), 30)],
      RULE,
    )
    expect(out).toEqual([
      { at: at(1, 2), to: 'night' },
      { at: at(1, 4), to: 'day' },
    ])
  })

  it('a reading inside the hysteresis band keeps the phase', () => {
    const out = replaySwitches([s(at(1, 1), 100), s(at(1, 2), 25), s(at(1, 3), 22)], RULE)
    expect(out).toEqual([])
  })

  it('holds a change back until the phase lasted minDwellMin', () => {
    const rule = { ...RULE, minDwellMin: 30 }
    const out = replaySwitches(
      [s(at(1, 6, 0), 100), s(at(1, 6, 10), 5), s(at(1, 6, 20), 5), s(at(1, 6, 40), 5)],
      rule,
    )
    // day since 06:00: dark readings at 06:10 and 06:20 are inside the dwell; 06:40 is past it
    expect(out).toEqual([{ at: at(1, 6, 40), to: 'night' }])
  })

  it('sorts unordered samples', () => {
    const out = replaySwitches([s(at(1, 3), 5), s(at(1, 1), 100), s(at(1, 2), 100)], RULE)
    expect(out).toEqual([{ at: at(1, 3), to: 'night' }])
  })
})

describe('estimateSwitchTimes', () => {
  it('says there is no history for no samples, never a number', () => {
    expect(estimateSwitchTimes([], RULE)).toEqual({ kind: 'no-history' })
  })

  it('takes the median over days that have both switches', () => {
    const samples = [
      ...ordinaryDay(1, [7, 40], [17, 5]),
      ...ordinaryDay(2, [7, 50], [17, 15]),
      ...ordinaryDay(3, [8, 30], [18, 0]),
    ]
    expect(estimateSwitchTimes(samples, RULE)).toEqual({
      kind: 'ok',
      dayAtMinute: 7 * 60 + 50,
      nightAtMinute: 17 * 60 + 15,
      days: 3,
    })
  })

  it('a day that stays dark (both switches missing) is not counted', () => {
    const dark = [s(at(2, 5), 1), s(at(2, 12), 2), s(at(2, 20), 1)]
    const out = estimateSwitchTimes(
      [...ordinaryDay(1), ...dark, ...ordinaryDay(3, [9, 0], [19, 0])],
      RULE,
    )
    expect(out).toMatchObject({ kind: 'ok', days: 2 })
  })

  it('a day with only one of the switches is not counted', () => {
    const onlyRise = [s(at(2, 5), 2), s(at(2, 8), 80), s(at(2, 20), 80)]
    const out = estimateSwitchTimes([...ordinaryDay(1), ...onlyRise], RULE)
    expect(out).toMatchObject({
      kind: 'ok',
      days: 1,
      dayAtMinute: 7 * 60 + 40,
    })
  })

  it('uses only the FIRST switch of each kind in a day', () => {
    const flicker = [
      s(at(1, 5), 2),
      s(at(1, 7, 40), 80),
      s(at(1, 9), 1), // a cloud: day -> night
      s(at(1, 9, 30), 90), // back to day
      s(at(1, 17), 3),
    ]
    expect(estimateSwitchTimes(flicker, RULE)).toMatchObject({
      kind: 'ok',
      dayAtMinute: 7 * 60 + 40,
      nightAtMinute: 9 * 60,
      days: 1,
    })
  })

  it('readings that never produce both switches say so, with how much history there is', () => {
    const out = estimateSwitchTimes([s(at(1, 5), 1), s(at(1, 12), 2), s(at(2, 12), 3)], RULE)
    expect(out).toEqual({ kind: 'no-complete-day', samples: 3, days: 2 })
  })

  it('answers with the thresholds it is given, so a changed draft changes the answer', () => {
    const samples = ordinaryDay(1)
    expect(estimateSwitchTimes(samples, RULE).kind).toBe('ok')
    // day would need 520 lux: the 500 lux of noon never gets there
    const strict = estimateSwitchTimes(samples, {
      darkBelow: 20,
      hysteresis: 500,
      minDwellMin: 0,
    })
    expect(strict.kind).toBe('no-complete-day')
  })

  it('a long dwell removes a short dark spell the sensor reported', () => {
    const samples = [s(at(1, 5), 2), s(at(1, 7, 40), 80), s(at(1, 7, 50), 1), s(at(1, 8, 20), 90)]
    const out = estimateSwitchTimes(samples, { ...RULE, minDwellMin: 60 })
    expect(out.kind).toBe('no-complete-day')
  })
})

describe('estimateSwitchTimes in a named zone', () => {
  const utc = (day: number, h: number, m = 0): number => Date.UTC(2026, 0, day, h, m)
  const samples = [
    s(utc(10, 2), 2),
    s(utc(10, 7, 40), 80),
    s(utc(10, 17, 5), 5),
    s(utc(11, 2), 2),
    s(utc(11, 7, 40), 80),
    s(utc(11, 17, 5), 5),
  ]

  it("reads the minutes in the given zone, not the viewer's", () => {
    expect(estimateSwitchTimes(samples, RULE, { timeZone: 'UTC', locale: 'en' })).toMatchObject({
      kind: 'ok',
      dayAtMinute: 7 * 60 + 40,
      nightAtMinute: 17 * 60 + 5,
    })
    // Tokyo is UTC+9 all year: 07:40 UTC is 16:40 there.
    expect(
      estimateSwitchTimes(samples, RULE, { timeZone: 'Asia/Tokyo', locale: 'en' }),
    ).toMatchObject({
      kind: 'ok',
      dayAtMinute: 16 * 60 + 40,
    })
  })

  it('groups days by the zone: UTC evening is the next morning in Tokyo', () => {
    // 20:00 UTC on the 10th is 05:00 on the 11th in Tokyo: dark, day at 07:00, night at 17:00.
    const crossing = [s(utc(10, 20), 2), s(utc(10, 22), 80), s(utc(11, 8), 5)]
    expect(
      estimateSwitchTimes(crossing, RULE, { timeZone: 'Asia/Tokyo', locale: 'en' }),
    ).toMatchObject({
      kind: 'ok',
      days: 1,
      dayAtMinute: 7 * 60,
      nightAtMinute: 17 * 60,
    })
    // In UTC the day switch (10th) and the night switch (11th) are on different days.
    expect(estimateSwitchTimes(crossing, RULE, { timeZone: 'UTC', locale: 'en' }).kind).toBe(
      'no-complete-day',
    )
  })
})
