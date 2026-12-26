import { describe, expect, it } from 'vitest'
import type { CurvePart } from '../device-report-curve.js'
import { deviceReportWindow, readEnergyReport } from '../device-report-read.js'
import {
  counterOver,
  fakeHistory,
  gaugeOver,
  powerResult,
  type SeriesScript,
} from './history-fake.js'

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
  const night = (t: number): boolean => hoursIn(t) < 6 || hoursIn(t) >= 14
  /** A day of sun that rises and sets as a real one: it leaves rest, and returns to it, slowly. */
  const sunny = (t: number): number | null => {
    if (night(t)) return null
    const edge = Math.min(hoursIn(t) - 6, 14 - hoursIn(t))
    return edge < 0.1 ? 60 : edge > 7.8 ? 0 : 1500
  }

  it('is the mean of each of six parts of a day', async () => {
    const curve = await curveOf({
      'solar.powerW': gaugeOver(sunny, 0),
      'house.powerW': gaugeOver(() => 400),
    })
    expect(curve.map(({ fromMs }) => hoursIn(fromMs))).toEqual([0, 4, 8, 12, 16, 20])
    expect(curve.slice(0, 3).map(({ solarW }) => solarW)).toEqual([
      v(0),
      { kind: 'value', value: expect.closeTo(720, -2) },
      { kind: 'value', value: expect.closeTo(1500, -1) },
    ])
    expect(curve.map(({ houseW }) => houseW)).toEqual(Array(6).fill(v(400)))
  })

  it('the sun at rest is 0 until it rises, when it rises slowly', async () => {
    const curve = await curveOf({ 'solar.powerW': gaugeOver(sunny, 0) })
    expect(curve[0]).toMatchObject({ solarW: v(0), houseW: { kind: 'absent' } })
  })

  it('a sun that comes back at full power was not at rest: nobody knows since when', async () => {
    const curve = await curveOf({
      'solar.powerW': gaugeOver((t) => (hoursIn(t) >= 12 && hoursIn(t) < 16 ? 900 : null), 0),
    })
    expect(curve[0]?.solarW).toEqual(NA)
    expect(curve[3]?.solarW).toEqual(v(900))
  })

  it('a sun at rest that says nothing more is unknown to the end', async () => {
    const curve = await curveOf({
      'solar.powerW': gaugeOver((t) => (hoursIn(t) < 8 ? 0 : null), 0),
      'house.powerW': gaugeOver(() => 400),
    })
    expect(curve[5]?.solarW).toEqual(NA)
  })

  it('a dead sun is not drawn as live power because the house is being read', async () => {
    const curve = await curveOf({
      'solar.powerW': gaugeOver((t) => (hoursIn(t) < 4 ? 3000 : null)),
      'house.powerW': gaugeOver(() => 400),
    })
    expect(curve.map(({ solarW }) => solarW)).toEqual([v(3000), NA, NA, NA, NA, NA])
    expect(curve.map(({ houseW }) => houseW)).toEqual(Array(6).fill(v(400)))
  })

  it('a steady load is known while its own counter moves, and no longer', async () => {
    const curve = await curveOf({
      'house.powerW': gaugeOver(() => null, 300),
      'house.energyKwh': counterOver((t) => (hoursIn(t) < 12 ? 0.025 : null)),
    })
    expect(curve.map(({ houseW }) => houseW)).toEqual([v(300), v(300), v(300), NA, NA, NA])
  })

  it('the house has its heat pump in it', async () => {
    const curve = await curveOf({
      'house.powerW': gaugeOver(() => 400),
      'heatPump.powerW': gaugeOver(() => 1000),
    })
    expect(curve.map(({ houseW }) => houseW)).toEqual(Array(6).fill(v(1400)))
  })

  it('the house is drawn alone, all along, when its heat pump is not known', async () => {
    const pumps: readonly SeriesScript[] = [
      { 'heatPump.powerW': gaugeOver((t) => (hoursIn(t) < 12 ? 1000 : null)) },
      { 'heatPump.powerW': 'throw' },
      { 'heatPump.energyKwh': counterOver(() => 0.1) },
    ]
    for (const pump of pumps) {
      const script = { 'house.powerW': gaugeOver(() => 400), ...pump }
      const report = await readEnergyReport(fakeHistory(script), 7, window)
      expect(report.curve.map(({ houseW }) => houseW)).toEqual(Array(6).fill(v(400)))
      expect(report.curveOmitsHeatPump).toBe(true)
    }
  })

  it('a heat pump that is off is 0 for a day at most', async () => {
    const off = (heldAt: number) =>
      readEnergyReport(
        fakeHistory({
          'house.powerW': gaugeOver(() => 400),
          'heatPump.powerW': ({ resolution }) => ({
            resolution,
            truncated: false,
            series: [
              {
                scope: '',
                before: { t: heldAt, value: 0, state: null },
                derivedFrom: null,
                points: [],
              },
            ],
          }),
        }),
        7,
        window,
      )
    expect((await off(window.fromMs - HOUR)).curveOmitsHeatPump).toBe(false)
    expect((await off(window.fromMs - 30 * HOUR)).curveOmitsHeatPump).toBe(true)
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
