import { describe, expect, it } from 'vitest'
import {
  type DaylightPhaseReading,
  type DaylightSensorSettings,
  advanceSensorPhase,
  sensorValueOf,
  siteWithPhase,
  sunPhaseAt,
} from '../daylight-phase.js'
import { type TimeSite, occurrenceOn } from '../time-spec.js'

const MIN = 60_000
const SENSOR: DaylightSensorSettings = {
  source: 'sensor',
  deviceId: 7,
  cap: 'illuminance-sensor',
  fieldPath: 'illuminance',
  darkBelow: 20,
  hysteresis: 30,
  minDwellMin: 10,
}
const reading = (phase: 'day' | 'night', since: number): DaylightPhaseReading => ({
  phase,
  since,
  source: 'sensor',
})

describe('advanceSensorPhase', () => {
  it('starts from the first reading, with no dwell to honour', () => {
    expect(advanceSensorPhase(null, SENSOR, 5, 1_000)).toEqual(reading('night', 1_000))
    expect(advanceSensorPhase(null, SENSOR, 500, 1_000)).toEqual(reading('day', 1_000))
  })

  it('goes dark below the threshold and light only above threshold + hysteresis', () => {
    const day = reading('day', 0)
    const instant = { ...SENSOR, minDwellMin: 0 }
    const dark = advanceSensorPhase(day, instant, 19, 20 * MIN)
    expect(dark).toEqual(reading('night', 20 * MIN))
    // Between 20 and 50 the night stays: the hysteresis band.
    expect(advanceSensorPhase(dark, instant, 35, 40 * MIN)).toBe(dark)
    expect(advanceSensorPhase(dark, instant, 49, 40 * MIN)).toBe(dark)
    expect(advanceSensorPhase(dark, instant, 50, 40 * MIN)).toEqual(reading('day', 40 * MIN))
  })

  it('keeps the day inside the band too', () => {
    const day = reading('day', 0)
    expect(advanceSensorPhase(day, SENSOR, 20, 30 * MIN)).toBe(day)
    expect(advanceSensorPhase(day, SENSOR, 35, 30 * MIN)).toBe(day)
  })

  it('switches only after the TARGET held continuously for the dwell (pending-since)', () => {
    const night = reading('night', 100 * MIN)
    // Bright for the first time at 200 min: pending, not a switch.
    const pending = advanceSensorPhase(night, SENSOR, 900, 200 * MIN)
    expect(pending).toEqual({ ...night, pendingSince: 200 * MIN })
    // 5 min later still bright: too soon; the pending start is kept.
    const still = advanceSensorPhase(pending, SENSOR, 900, 205 * MIN)
    expect(still).toEqual({ ...night, pendingSince: 200 * MIN })
    // 10 min after it started: the phase flips and starts NOW, with no pending left.
    expect(advanceSensorPhase(still, SENSOR, 900, 210 * MIN)).toEqual(reading('day', 210 * MIN))
  })

  it('a dark dip shorter than the dwell in an old day never switches', () => {
    const day = reading('day', 0)
    const dip = advanceSensorPhase(day, SENSOR, 0, 500 * MIN) // 0 lx at 08:20
    expect(dip.phase).toBe('day')
    const back = advanceSensorPhase(dip, SENSOR, 212, 501 * MIN)
    expect(back).toEqual(day) // the pending start is dropped
    // A later dark sample starts a NEW pending period: still no switch.
    expect(advanceSensorPhase(back, SENSOR, 0, 508 * MIN).phase).toBe('day')
  })

  it('the hysteresis band keeps the phase and resets the pending start', () => {
    const day = reading('day', 0)
    const pending = advanceSensorPhase(day, SENSOR, 0, 100 * MIN)
    const band = advanceSensorPhase(pending, SENSOR, 35, 106 * MIN)
    expect(band).toEqual(day)
    // Dark again at 108: pending restarts at 108, so 112 is not yet a switch.
    const again = advanceSensorPhase(band, SENSOR, 0, 108 * MIN)
    expect(advanceSensorPhase(again, SENSOR, 0, 112 * MIN).phase).toBe('day')
    expect(advanceSensorPhase(again, SENSOR, 0, 118 * MIN)).toEqual(reading('night', 118 * MIN))
  })

  it('a stored reading without pendingSince (older shape) still advances', () => {
    const old: DaylightPhaseReading = { phase: 'day', since: 0, source: 'sensor' }
    expect(advanceSensorPhase(old, SENSOR, 0, 500 * MIN).phase).toBe('day')
    expect(advanceSensorPhase(old, { ...SENSOR, minDwellMin: 0 }, 0, 500 * MIN)).toEqual(
      reading('night', 500 * MIN),
    )
  })

  it('treats a previous sun reading as no history (recovering from the fallback)', () => {
    const sun: DaylightPhaseReading = { phase: 'day', since: 99 * MIN, source: 'sun' }
    expect(advanceSensorPhase(sun, SENSOR, 1, 100 * MIN)).toEqual(reading('night', 100 * MIN))
  })
})

describe('sunPhaseAt', () => {
  const ROME: TimeSite = { lat: 41.9028, lon: 12.4964, timeZone: 'Europe/Rome' }
  const sunset = occurrenceOn({ kind: 'sun', event: 'sunset', offsetMin: 0 }, '2026-01-14', ROME)
  const sunrise = occurrenceOn({ kind: 'sun', event: 'sunrise', offsetMin: 0 }, '2026-01-15', ROME)

  it('is the day since sunrise, the night since sunset', () => {
    if (sunset === null || sunrise === null) throw new Error('rome has a sun')
    expect(sunPhaseAt(ROME, sunset - MIN)?.phase).toBe('day')
    expect(sunPhaseAt(ROME, sunset + MIN)).toEqual({
      phase: 'night',
      since: sunset,
      source: 'sun',
    })
    expect(sunPhaseAt(ROME, sunrise + MIN)).toMatchObject({ phase: 'day', source: 'sun' })
  })

  it('is null on a site without a location', () => {
    expect(sunPhaseAt({ lat: 0, lon: 0, timeZone: 'UTC', zoneOnly: true }, 1)).toBeNull()
  })
})

describe('siteWithPhase and sensorValueOf', () => {
  const site = { lat: 41.9, lon: 12.5, timeZone: 'Europe/Rome' }
  it('attaches only a sensor phase; a sun answer or none leaves the site as it was', () => {
    const sensor = { phase: 'night' as const, since: 1, source: 'sensor' as const }
    expect(siteWithPhase(site, { phase: sensor }).phase).toEqual(sensor)
    expect(siteWithPhase(site, { phase: { ...sensor, source: 'sun' } })).toBe(site)
    expect(siteWithPhase(site, { phase: null })).toBe(site)
    expect(siteWithPhase(site, null)).toBe(site)
  })
  it('reads a dotted numeric path, and nothing else', () => {
    expect(sensorValueOf({ a: { b: 12 } }, 'a.b')).toBe(12)
    expect(sensorValueOf({ a: { b: '12' } }, 'a.b')).toBeNull()
    expect(sensorValueOf({ a: null }, 'a.b')).toBeNull()
    expect(sensorValueOf({ a: Number.NaN }, 'a')).toBeNull()
    expect(sensorValueOf(undefined, 'a')).toBeNull()
  })
})
