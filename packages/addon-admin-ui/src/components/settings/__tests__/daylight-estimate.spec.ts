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
    s(at(day, 0, 30), 2),
    s(at(day, 5), 2),
    s(at(day, rise[0], rise[1]), 80),
    s(at(day, 12), 500),
    s(at(day, set[0], set[1]), 5),
    s(at(day, 22), 0),
    s(at(day, 23, 30), 0),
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

  it('a value that holds across a silent night still elapses the dwell (5-minute re-checks)', () => {
    const rule = { ...RULE, minDwellMin: 10 }
    const out = replaySwitches(
      [
        s(at(1, 12), 500),
        s(at(1, 17, 0), 1),
        s(at(2, 7, 0), 1),
        s(at(2, 8, 0), 500),
        s(at(2, 9, 0), 500),
      ],
      rule,
    )
    expect(out).toEqual([
      { at: at(1, 17, 10), to: 'night' },
      { at: at(2, 8, 10), to: 'day' },
    ])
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

  it('takes the FIRST dawn and the LAST dusk of a day: a cloud in between is neither', () => {
    const flicker = [
      s(at(1, 0, 30), 2),
      s(at(1, 5), 2),
      s(at(1, 7, 40), 80),
      s(at(1, 9), 1), // a cloud: day -> night
      s(at(1, 9, 30), 90), // back to day
      s(at(1, 17), 3),
      s(at(1, 23, 30), 0),
    ]
    expect(estimateSwitchTimes(flicker, RULE)).toMatchObject({
      kind: 'ok',
      dayAtMinute: 7 * 60 + 40,
      nightAtMinute: 17 * 60,
      days: 1,
    })
  })

  it('a dark switch before the morning one is not the evening', () => {
    const lateNight = [
      s(at(1, 0, 30), 100),
      s(at(1, 1), 1), // still the previous evening's light going out
      s(at(1, 7, 40), 80),
      s(at(1, 23, 30), 80),
    ]
    expect(estimateSwitchTimes(lateNight, RULE).kind).toBe('no-complete-day')
  })

  it('counts only local days fully inside the window, never the two cut-off ends', () => {
    // 7 x 24 h from 09:06 on day 1 to 09:06 on day 8: 8 calendar days touched, 6 of them whole.
    const samples: HistorySample[] = [s(at(1, 9, 6), 500)]
    for (let day = 2; day <= 7; day += 1) samples.push(...ordinaryDay(day))
    samples.push(s(at(1, 17, 5), 5), s(at(8, 9, 6), 500))
    samples.sort((a, b) => a.t - b.t)
    const out = estimateSwitchTimes(samples, RULE)
    expect(out).toMatchObject({ kind: 'ok', days: 6 })
  })

  it('a 30 second zero in daylight is not a dusk under a 10 minute dwell', () => {
    const rule = { darkBelow: 2, hysteresis: 3, minDwellMin: 10 }
    const day = (d: number): HistorySample[] => [
      s(at(d, 0, 30), 0),
      s(at(d, 7, 50), 5.2),
      s(at(d, 8, 0), 60),
      s(at(d, 8, 32), 200),
      s(at(d, 8, 32) + 30_000, 0),
      s(at(d, 8, 33), 212),
      s(at(d, 12), 15000),
      s(at(d, 17, 0), 1.5),
      s(at(d, 17, 10), 0.5),
      s(at(d, 23, 30), 0),
    ]
    const samples = [...day(1), ...day(2), ...day(3)]
    const out = estimateSwitchTimes(samples, rule)
    expect(out).toMatchObject({
      kind: 'ok',
      days: 3,
      dayAtMinute: 8 * 60,
      nightAtMinute: 17 * 60 + 10,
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
  const utcDay = (d: number): HistorySample[] => [
    s(utc(d, 0, 30), 2),
    s(utc(d, 7, 40), 80),
    s(utc(d, 12, 5), 5),
    s(utc(d, 23, 30), 2),
  ]
  const samples = [...utcDay(10), ...utcDay(11), ...utcDay(12)]

  it("reads the minutes in the given zone, not the viewer's", () => {
    expect(estimateSwitchTimes(samples, RULE, { timeZone: 'UTC', locale: 'en' })).toMatchObject({
      kind: 'ok',
      dayAtMinute: 7 * 60 + 40,
      nightAtMinute: 12 * 60 + 5,
      days: 3,
    })
    // Tokyo is UTC+9 all year: 07:40 UTC is 16:40 there; its end days are cut off, two remain.
    expect(
      estimateSwitchTimes(samples, RULE, { timeZone: 'Asia/Tokyo', locale: 'en' }),
    ).toMatchObject({
      kind: 'ok',
      dayAtMinute: 16 * 60 + 40,
      nightAtMinute: 21 * 60 + 5,
      days: 2,
    })
  })

  it('groups days by the zone: UTC evening is the next morning in Tokyo', () => {
    // 15:30 UTC on the 10th is 00:30 on the 11th in Tokyo: dark, day at 07:00, night at 17:00.
    const crossing = [
      s(utc(10, 15, 30), 2),
      s(utc(10, 22), 80),
      s(utc(11, 8), 5),
      s(utc(11, 14, 30), 0),
    ]
    expect(
      estimateSwitchTimes(crossing, RULE, { timeZone: 'Asia/Tokyo', locale: 'en' }),
    ).toMatchObject({
      kind: 'ok',
      days: 1,
      dayAtMinute: 7 * 60,
      nightAtMinute: 17 * 60,
    })
    // In UTC both end days are cut off: nothing is whole.
    expect(estimateSwitchTimes(crossing, RULE, { timeZone: 'UTC', locale: 'en' }).kind).toBe(
      'no-complete-day',
    )
  })
})
