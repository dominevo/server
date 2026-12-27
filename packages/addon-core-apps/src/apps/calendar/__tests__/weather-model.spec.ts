/** The weather's decisions without React (planning#1660): dates, hours of a day, what "now" is, when a forecast is old. */
import { WEATHER_BELIEVED_MS, WEATHER_PLACE_NAME_MAX_LENGTH } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  BELIEVED_MS,
  PLACE_NAME_MAX,
  answerAt,
  dateOfDay,
  dateInZone,
  dayByDate,
  daysAfter,
  hoursNeeded,
  hoursOfDate,
  momentOf,
  monthAsk,
  nowOf,
  precipitationLine,
  staleOf,
  uvLevelOf,
  valuesEndMs,
} from '../weather-model.js'
import { HOUR_MS, day, hour, ready } from './weather-fixtures.js'

const ROME = 'Europe/Rome'
const NEW_YORK = 'America/New_York'
/** 14 December 2026, 14:00 in Rome. */
const NOON = Date.UTC(2026, 11, 14, 13)

describe('dates', () => {
  it('a day of the grid is named by its calendar date, whatever the hour', () => {
    expect(dateOfDay(new Date(2026, 11, 4).getTime())).toBe('2026-12-04')
    expect(dateOfDay(new Date(2026, 0, 31, 23, 59).getTime())).toBe('2026-01-31')
  })
  it('an instant is on the date of the place, not of the phone', () => {
    const late = Date.UTC(2026, 11, 15, 2)
    expect(dateInZone(late, ROME)).toBe('2026-12-15')
    expect(dateInZone(late, NEW_YORK)).toBe('2026-12-14')
  })
  it('a month is asked by its grid, as far as a forecast can reach; one that ended before today is not asked', () => {
    expect(
      monthAsk({
        firstDayMs: new Date(2026, 10, 30).getTime(),
        endDayMs: new Date(2027, 0, 4).getTime(),
        todayMs: new Date(2026, 11, 14).getTime(),
      }),
    ).toEqual({ from: '2026-11-30', to: '2026-12-30' })
    expect(
      monthAsk({
        firstDayMs: new Date(2026, 9, 26).getTime(),
        endDayMs: new Date(2026, 11, 7).getTime(),
        todayMs: new Date(2026, 11, 14).getTime(),
      }),
    ).toBeNull()
  })
  it('a month that starts past the last day a forecast can have is not asked', () => {
    expect(
      monthAsk({
        firstDayMs: new Date(2027, 1, 1).getTime(),
        endDayMs: new Date(2027, 2, 1).getTime(),
        todayMs: new Date(2026, 11, 14).getTime(),
      }),
    ).toBeNull()
  })
  it('the days there are, by date; a day the source does not know is absent', () => {
    const days = dayByDate(ready({ forecast: { daily: [day('2026-12-14')] } }))
    expect(days.has('2026-12-14')).toBe(true)
    expect(days.has('2026-12-15')).toBe(false)
    expect(dayByDate(undefined).size).toBe(0)
    expect(dayByDate({ state: 'home-not-set' }).size).toBe(0)
  })
  it('the days after today leave today out', () => {
    expect(
      daysAfter([day('2026-12-14'), day('2026-12-15')], '2026-12-14').map((d) => d.date),
    ).toEqual(['2026-12-15'])
    expect(daysAfter(null, '2026-12-14')).toEqual([])
  })
})

describe('the hours of a day', () => {
  const hours = Array.from({ length: 40 }, (_, i) =>
    hour(NOON + i * HOUR_MS, {
      temperature: i < 20 ? 5 : null,
      condition: i < 20 ? 'rain' : 'unknown',
    }),
  )
  it('asks as many hours as reach the end of that date', () => {
    expect(hoursNeeded('2026-12-14', '2026-12-14')).toBe(48)
    expect(hoursNeeded('2026-12-16', '2026-12-14')).toBe(96)
    expect(hoursNeeded('2027-06-01', '2026-12-14')).toBe(385)
  })
  it('are those of the date in the zone of the place', () => {
    expect(hoursOfDate(hours, '2026-12-14', ROME)).toHaveLength(10)
    expect(hoursOfDate(hours, '2026-12-14', NEW_YORK)).toHaveLength(16)
    expect(hoursOfDate(null, '2026-12-14', ROME)).toEqual([])
  })
  it('stop where the source has no more values, and that moment is told', () => {
    // 15 December: values until 10:00 in Rome.
    const rows = hoursOfDate(hours, '2026-12-15', ROME)
    expect(rows).toHaveLength(10)
    expect(valuesEndMs(rows, '2026-12-15', ROME)).toBe(NOON + 20 * HOUR_MS)
  })
  it('a day whose hours reach its end has no such moment', () => {
    expect(valuesEndMs(hoursOfDate(hours, '2026-12-14', ROME), '2026-12-14', ROME)).toBeNull()
    expect(valuesEndMs([], '2026-12-14', ROME)).toBeNull()
  })
})

describe('now', () => {
  const current = { ...hour(NOON, { condition: 'cloudy', temperature: 12 }), atMs: NOON }
  it('is the reading of the source while the forecast is fresh', () => {
    expect(
      nowOf(ready({ forecast: { current, hourly: [hour(NOON, { temperature: 9 })] } })),
    ).toEqual({ condition: 'cloudy', isDay: true, temperature: 12, forecastForMs: null })
  })
  it('is the hour foreseen for this moment when the forecast is hours old', () => {
    const old = ready({
      fetchedAtMs: NOON - 6 * HOUR_MS,
      ageMs: 10 * HOUR_MS,
      forecast: {
        current,
        hourly: [hour(NOON + 4 * HOUR_MS, { condition: 'rain', temperature: 9 })],
      },
    })
    expect(nowOf(old)).toEqual({
      condition: 'rain',
      isDay: true,
      temperature: 9,
      forecastForMs: NOON + 4 * HOUR_MS,
    })
  })
  it('is nothing when an old forecast has no hour for it: the old reading is not shown as now', () => {
    expect(nowOf(ready({ ageMs: 10 * HOUR_MS, forecast: { current } }))).toBeNull()
    expect(nowOf(ready())).toBeNull()
  })
})

describe('an answer some time after it was received', () => {
  /** Received at this moment of the phone, whose clock is two hours behind the hub's. */
  const RECEIVED = NOON - 2 * HOUR_MS
  const rain = {
    state: 'expected',
    kind: 'rain',
    startMs: NOON,
    endMs: NOON + 3 * HOUR_MS,
    probability: 80,
    amount: 3,
  } as const
  const answer = ready({
    fetchedAtMs: NOON - HOUR_MS,
    ageMs: HOUR_MS,
    nextPrecipitation: rain,
    forecast: {
      current: { ...hour(NOON, { temperature: 12 }), atMs: NOON },
      hourly: Array.from({ length: 24 }, (_, i) => hour(NOON + i * HOUR_MS, { temperature: i })),
      daily: [day('2026-12-14'), day('2026-12-15')],
    },
  })
  const after = (hours: number): ReturnType<typeof ready> => {
    const aged = answerAt(answer, RECEIVED, RECEIVED + hours * HOUR_MS)
    if (aged.state !== 'ready') throw new Error('not ready')
    return aged
  }
  it('is as old as the hub said plus what passed here, whatever the clock of the phone says', () => {
    expect(after(0).ageMs).toBe(HOUR_MS)
    expect(after(3).ageMs).toBe(4 * HOUR_MS)
    expect(momentOf(after(3))).toBe(NOON + 3 * HOUR_MS)
    // A clock moved back makes nothing younger.
    expect(after(-5).ageMs).toBe(HOUR_MS)
  })
  it('expires by itself at the age the contract names', () => {
    expect(BELIEVED_MS).toBe(WEATHER_BELIEVED_MS)
    expect(after(4.9).expired).toBe(false)
    expect(after(5).expired).toBe(true)
    expect(staleOf(after(5))).toEqual({ why: 'old', turnAtMs: null })
  })
  it('has no hour and no day that passed', () => {
    expect(after(0).forecast.hourly).toHaveLength(24)
    expect(after(2.5).forecast.hourly?.[0]?.startMs).toBe(NOON + 2 * HOUR_MS)
    expect(after(12).forecast.daily?.map((entry) => entry.date)).toEqual(['2026-12-15'])
  })
  it('now becomes the hour foreseen for this moment, never the first one it came with', () => {
    expect(nowOf(after(2.5))).toMatchObject({
      temperature: 2,
      forecastForMs: NOON + 2 * HOUR_MS,
    })
    expect(nowOf(after(30))).toBeNull()
  })
  it('rain that ended is not told any more', () => {
    expect(after(2).nextPrecipitation).toEqual(rain)
    expect(after(3).nextPrecipitation).toEqual({ state: 'unknown' })
    const open = answerAt({ ...answer, nextPrecipitation: { ...rain, endMs: null } }, 0, 0)
    expect(open).toMatchObject({ nextPrecipitation: { state: 'expected' } })
    // Past the last hour the source knows nobody says that it still rains.
    expect(
      answerAt({ ...answer, nextPrecipitation: { ...rain, endMs: null } }, 0, 24 * HOUR_MS),
    ).toMatchObject({ nextPrecipitation: { state: 'unknown' } })
  })
  it('a turn that has come is not announced', () => {
    const waits = { ...answer, waitsForTurnUntilMs: NOON + HOUR_MS }
    expect(answerAt(waits, 0, 0)).toMatchObject({ waitsForTurnUntilMs: NOON + HOUR_MS })
    expect(answerAt(waits, 0, HOUR_MS)).toMatchObject({ waitsForTurnUntilMs: null })
  })
  it('an answer without a forecast stays what it is', () => {
    const none = { state: 'home-not-set' } as const
    expect(answerAt(none, 0, HOUR_MS)).toBe(none)
  })
})

describe('the limits written here', () => {
  it('are those of the contract', () => {
    expect(PLACE_NAME_MAX).toBe(WEATHER_PLACE_NAME_MAX_LENGTH)
  })
})

describe('staleOf', () => {
  it('is null for a forecast nothing is wrong with', () => {
    expect(staleOf(ready())).toBeNull()
  })
  it('names why, and keeps the age', () => {
    expect(
      staleOf(ready({ refreshFailure: { reason: 'timeout', atMs: 1 }, ageMs: 10 * HOUR_MS })),
    ).toEqual({ why: 'timeout', turnAtMs: null })
    expect(staleOf(ready({ waitsForTurnUntilMs: 5, ageMs: 10 * HOUR_MS }))).toEqual({
      why: 'turn',
      turnAtMs: 5,
    })
    expect(staleOf(ready({ expired: true, ageMs: 10 * HOUR_MS }))).toEqual({
      why: 'old',
      turnAtMs: null,
    })
  })
})

describe('precipitationLine', () => {
  const expected = {
    state: 'expected',
    kind: 'rain',
    startMs: NOON + 2 * HOUR_MS,
    endMs: NOON + 5 * HOUR_MS,
    probability: 80,
    amount: 3,
  } as const
  it('from an hour of today, of tomorrow, or until when it already falls', () => {
    expect(precipitationLine(expected, NOON, ROME)).toEqual({
      kind: 'rain',
      when: 'today',
      atMs: NOON + 2 * HOUR_MS,
    })
    expect(precipitationLine({ ...expected, startMs: NOON + 14 * HOUR_MS }, NOON, ROME)).toEqual({
      kind: 'rain',
      when: 'tomorrow',
      atMs: NOON + 14 * HOUR_MS,
    })
    expect(
      precipitationLine({ ...expected, startMs: NOON, endMs: NOON + HOUR_MS }, NOON + 60_000, ROME),
    ).toEqual({ kind: 'rain', when: 'until', atMs: NOON + HOUR_MS })
    expect(
      precipitationLine({ ...expected, startMs: NOON, endMs: null }, NOON + 60_000, ROME),
    ).toEqual({ kind: 'rain', when: 'now', atMs: null })
  })
  it('says "none" only for the whole day ahead, and nothing when it is not known', () => {
    expect(precipitationLine({ state: 'none', untilMs: NOON + 24 * HOUR_MS }, NOON, ROME)).toEqual({
      kind: 'none',
    })
    expect(precipitationLine({ state: 'none', untilMs: NOON + 5 * HOUR_MS }, NOON, ROME)).toBeNull()
    expect(precipitationLine({ state: 'unknown' }, NOON, ROME)).toBeNull()
  })
})

describe('uvLevelOf', () => {
  it('follows the international scale; not known has no level', () => {
    expect([0, 2.4, 3, 6, 8, 11].map(uvLevelOf)).toEqual([
      'low',
      'low',
      'moderate',
      'high',
      'veryHigh',
      'extreme',
    ])
    expect(uvLevelOf(null)).toBeNull()
  })
})
