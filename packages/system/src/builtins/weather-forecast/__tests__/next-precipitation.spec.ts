import type { WeatherHour } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { nextPrecipitationOf } from '../next-precipitation.js'
import { HOUR, hourOf } from './support.js'

const T0 = Date.UTC(2026, 0, 10, 12)
const rows = (...over: Partial<WeatherHour>[]) => over.map((o, i) => hourOf(T0 + i * HOUR, o))
const DRY = {}
const WET = { condition: 'rain', precipitation: 1.2, precipitationProbability: 70 } as const
const SNOW = { condition: 'snow', precipitation: 0.5, precipitationProbability: 90 } as const
const SILENT = { precipitation: null, precipitationProbability: null }

describe('nextPrecipitationOf', () => {
  it('rain from the third hour to the fifth, its total and its highest chance', () => {
    const answer = nextPrecipitationOf(
      rows(DRY, DRY, WET, { ...WET, precipitationProbability: 85 }, DRY, WET),
      T0,
    )
    expect(answer).toEqual({
      state: 'expected',
      kind: 'rain',
      startMs: T0 + 2 * HOUR,
      endMs: T0 + 4 * HOUR,
      probability: 85,
      amount: 2.4,
    })
  })

  it('snow is told apart; falling already, it started in the past', () => {
    expect(nextPrecipitationOf(rows(SNOW, SNOW, DRY), T0 + HOUR / 2)).toMatchObject({
      kind: 'snow',
      startMs: T0,
      endMs: T0 + 2 * HOUR,
    })
  })

  it('has no end when the hours run out or stop saying', () => {
    expect(nextPrecipitationOf(rows(WET, WET), T0)).toMatchObject({ endMs: null })
    expect(nextPrecipitationOf(rows(WET, SILENT, DRY), T0)).toMatchObject({ endMs: null })
  })

  it('an unlikely shower and a trace are not rain; an unstated chance does not hide one', () => {
    const unlikely = { ...WET, precipitationProbability: 49 }
    const trace = { ...WET, precipitation: 0.05 }
    expect(nextPrecipitationOf(rows(unlikely, trace), T0)).toEqual({
      state: 'none',
      untilMs: T0 + 2 * HOUR,
    })
    expect(nextPrecipitationOf(rows({ ...WET, precipitationProbability: null }), T0)).toMatchObject(
      {
        state: 'expected',
        probability: null,
      },
    )
  })

  it('unknown is not dry', () => {
    expect(nextPrecipitationOf(null, T0)).toEqual({ state: 'unknown' })
    expect(nextPrecipitationOf(rows(SILENT, SILENT), T0)).toEqual({ state: 'unknown' })
    expect(nextPrecipitationOf(rows(DRY, SILENT, DRY), T0)).toEqual({
      state: 'none',
      untilMs: T0 + HOUR,
    })
  })

  it('looks one day ahead, not a week', () => {
    const week = Array.from({ length: 48 }, (_, i) => hourOf(T0 + i * HOUR, i === 30 ? WET : DRY))
    expect(nextPrecipitationOf(week, T0)).toEqual({ state: 'none', untilMs: T0 + 24 * HOUR })
  })
})
