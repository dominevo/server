import { describe, expect, it } from 'vitest'
import type { CurvePart } from '../device-report-curve.js'
import { deviceReportWindow, readEnergyReport } from '../device-report-read.js'
import { fakeHistory, gaugeOver, powerResult, type SeriesScript } from './history-fake.js'

const HOUR = 3_600_000
const END = Date.UTC(2026, 11, 10, 20)
const window = deviceReportWindow(END, 24)
const hoursIn = (t: number): number => (t - window.fromMs) / HOUR
const v = (value: number) => ({ kind: 'value', value })
const NA = { kind: 'unknown' }

async function curveOf(script: SeriesScript, hours = 24): Promise<readonly CurvePart[]> {
  return (await readEnergyReport(fakeHistory(script), 7, deviceReportWindow(END, hours))).curve
}

describe('the power of the window, part by part', () => {
  it('is the mean of each of six parts of a day', async () => {
    const curve = await curveOf({
      'solar.powerW': gaugeOver((t) => (hoursIn(t) >= 12 && hoursIn(t) < 14 ? 2000 : 0)),
      'house.powerW': gaugeOver(() => 400),
    })
    expect(curve.map(({ fromMs }) => hoursIn(fromMs))).toEqual([0, 4, 8, 12, 16, 20])
    expect(curve.map(({ solarW }) => solarW)).toEqual([v(0), v(0), v(0), v(1000), v(0), v(0)])
    expect(curve.map(({ houseW }) => houseW)).toEqual(Array(6).fill(v(400)))
  })

  it('a quiet sun holds its value while the house is still being read', async () => {
    const curve = await curveOf({
      'solar.powerW': gaugeOver(() => null, 0),
      'house.powerW': gaugeOver(() => 400),
    })
    expect(curve[0]?.solarW).toEqual(v(0))
  })

  it('hours nobody recorded are unknown, never 0, for the sun too', async () => {
    const recorded = (t: number): boolean => hoursIn(t) < 8 || hoursIn(t) >= 16
    const curve = await curveOf({
      'solar.powerW': gaugeOver((t) => (hoursIn(t) < 1 ? 0 : null), 0),
      'house.powerW': gaugeOver((t) => (recorded(t) ? 400 : null)),
    })
    const read = ['value', 'value', 'unknown', 'unknown', 'value', 'value']
    expect(curve.map(({ houseW }) => houseW.kind)).toEqual(read)
    expect(curve.map(({ solarW }) => solarW.kind)).toEqual(read)
  })

  it('a system that meters the sun alone reads its silent night as 0, a silent load as unknown', async () => {
    const solar = await curveOf({
      'solar.powerW': gaugeOver((t) => (hoursIn(t) >= 12 && hoursIn(t) < 16 ? 900 : null), 0),
    })
    expect(solar[0]).toMatchObject({ solarW: v(0), houseW: { kind: 'absent' } })
    const house = await curveOf({
      'house.powerW': gaugeOver((t) => (hoursIn(t) >= 12 ? 900 : null), 300),
    })
    expect(house[0]).toMatchObject({ houseW: NA, solarW: { kind: 'absent' } })
  })

  it('a failed or cut read is unknown in every part; no power series is no curve', async () => {
    const curve = await curveOf({
      'solar.powerW': 'throw',
      'house.powerW': powerResult([[window.fromMs, 0, 9]], { truncated: true }),
    })
    expect(curve).toHaveLength(6)
    for (const part of curve) expect(part).toMatchObject({ solarW: NA, houseW: NA })
    expect(await curveOf({})).toEqual([])
  })

  it.each([1, 2, 5, 7, 24, 25, 48, 49, 168, 744])('has three to six parts over %i h', async (h) => {
    const curve = await curveOf({ 'house.powerW': gaugeOver(() => 1) }, h)
    expect(curve.length).toBeGreaterThan(2)
    expect(curve.length).toBeLessThanOrEqual(6)
  })
})
