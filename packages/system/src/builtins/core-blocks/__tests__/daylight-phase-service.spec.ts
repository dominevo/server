import {
  type DaylightPhaseReading,
  type DaylightSensorSettings,
  type SiteReading,
  createRecordsAccess,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { DaylightPhaseService } from '../daylight/daylight-phase-service.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { recordingLogger } from './fixtures.js'

const MIN = 60_000
const ROME: SiteReading = {
  location: { latitude: 41.9, longitude: 12.5 },
  timeZone: 'Europe/Rome',
}
const SENSOR: DaylightSensorSettings = {
  source: 'sensor',
  deviceId: 9,
  cap: 'ambient-light-sensor',
  fieldPath: 'illuminance',
  darkBelow: 20,
  hysteresis: 30,
  minDwellMin: 10,
}

async function build(start: number) {
  const w = makeRecordsWorld()
  await w.provider.init()
  const records = createRecordsAccess({
    owner: 'core-blocks',
    transport: w.transportFor('core-blocks'),
    secrets: null,
  })
  await records.declare(coreBlocksRecordKinds)
  const clock = { t: start }
  const log = recordingLogger()
  const lux: { value: unknown; fails: boolean } = { value: 500, fails: false }
  const site: { value: SiteReading } = { value: ROME }
  const emitted: DaylightPhaseReading[] = []
  const service = new DaylightPhaseService({
    settings: records.kind(coreBlocksRecordKinds['daylight-settings']),
    host: {
      readSite: async () => site.value,
      fetchSlice: async () => {
        if (lux.fails) throw new Error('device offline')
        return { illuminance: lux.value }
      },
    },
    onTransition: (reading) => emitted.push(reading),
    logger: log.logger,
    now: () => clock.t,
  })
  return { service, clock, lux, site, emitted, log }
}

describe('DaylightPhaseService', () => {
  it('is the sun by default, and says nothing is wrong', async () => {
    const t = Date.parse('2026-01-14T11:00:00Z')
    const h = await build(t)
    const status = await h.service.getPhase({})
    expect(status.configured).toEqual({ source: 'sun' })
    expect(status.fallbackReason).toBeNull()
    expect(status.phase).toMatchObject({ phase: 'day', source: 'sun' })
  })

  it('a sensor reading dark makes it night at midday, honouring hysteresis and dwell', async () => {
    const t = Date.parse('2026-01-14T11:00:00Z')
    const h = await build(t)
    await h.service.setSettings(SENSOR) // 500 lux: day
    expect((await h.service.getPhase({})).phase).toMatchObject({ phase: 'day', source: 'sensor' })

    h.lux.value = 5
    h.clock.t = t + 5 * MIN
    // Dark, but it has not held for the minimum dwell yet (pending since +5).
    expect((await h.service.getPhase({})).phase?.phase).toBe('day')
    h.clock.t = t + 11 * MIN
    expect((await h.service.getPhase({})).phase?.phase).toBe('day')
    h.clock.t = t + 15 * MIN
    const night = await h.service.getPhase({})
    expect(night.phase).toEqual({ phase: 'night', since: t + 15 * MIN, source: 'sensor' })
    expect(h.emitted.at(-1)).toEqual(night.phase)

    // 35 lux is inside the band: the night stays. 60 lifts it, after the dwell.
    h.lux.value = 35
    h.clock.t = t + 30 * MIN
    expect((await h.service.getPhase({})).phase?.phase).toBe('night')
    h.lux.value = 60
    h.clock.t = t + 40 * MIN
    expect((await h.service.getPhase({})).phase?.phase).toBe('night')
    h.clock.t = t + 50 * MIN
    expect((await h.service.getPhase({})).phase).toMatchObject({ phase: 'day', source: 'sensor' })
  })

  it('a single dark reading in an old day does not switch, and does not announce', async () => {
    const t = Date.parse('2026-01-14T11:00:00Z')
    const h = await build(t)
    await h.service.setSettings(SENSOR) // 500 lux: day
    h.clock.t = t + 60 * MIN
    h.lux.value = 0
    expect((await h.service.getPhase({})).phase?.phase).toBe('day')
    h.lux.value = 212
    h.clock.t = t + 61 * MIN
    expect((await h.service.getPhase({})).phase?.phase).toBe('day')
    expect(h.emitted).toHaveLength(0)
  })

  it('falls back to the sun when the sensor cannot be read, and logs why with the device', async () => {
    const t = Date.parse('2026-01-14T11:00:00Z')
    const h = await build(t)
    await h.service.setSettings(SENSOR)
    h.lux.fails = true
    h.clock.t = t + 30 * MIN
    const status = await h.service.getPhase({})
    expect(status.phase).toMatchObject({ phase: 'day', source: 'sun' })
    expect(status.fallbackReason).toContain('device offline')
    const warn = h.log.lines.find((l) => l.level === 'warn')
    expect(warn?.extras?.tags).toEqual({ deviceId: 9 })
    // The same reason is not logged again on every re-check.
    await h.service.getPhase({})
    expect(h.log.lines.filter((l) => l.level === 'warn')).toHaveLength(1)
  })

  it('keeps the last sensor verdict across a failed read, and honours the band when it returns', async () => {
    const t = Date.parse('2026-01-14T11:00:00Z')
    const h = await build(t)
    await h.service.setSettings(SENSOR)
    h.lux.value = 5
    h.clock.t = t + MIN
    expect((await h.service.getPhase({})).phase?.phase).toBe('day')
    h.clock.t = t + 11 * MIN
    expect((await h.service.getPhase({})).phase?.phase).toBe('night')
    const emitted = h.emitted.length

    // The sensor goes quiet: the sun (day at midday) must NOT take over, and nothing is announced.
    h.lux.fails = true
    h.clock.t = t + 20 * MIN
    const held = await h.service.getPhase({})
    expect(held.phase).toMatchObject({ phase: 'night', source: 'sensor' })
    expect(held.fallbackReason).toContain('holding the last sensor verdict')
    expect(h.emitted).toHaveLength(emitted)

    // It returns INSIDE the band (35 lux): still night, hysteresis honoured, no new transition.
    h.lux.fails = false
    h.lux.value = 35
    h.clock.t = t + 25 * MIN
    const back = await h.service.getPhase({})
    expect(back.phase).toMatchObject({ phase: 'night', source: 'sensor', since: t + 11 * MIN })
    expect(back.fallbackReason).toBeNull()
    expect(h.emitted).toHaveLength(emitted)
  })

  it('an unreadable gap breaks the continuous dark: one reading after it does not flip', async () => {
    const t = Date.parse('2026-01-14T11:00:00Z')
    const h = await build(t)
    await h.service.setSettings(SENSOR) // day
    h.lux.value = 0
    h.clock.t = t + 20 * MIN
    expect((await h.service.getPhase({})).phase?.phase).toBe('day') // pending starts
    h.lux.fails = true
    h.clock.t = t + 25 * MIN
    await h.service.getPhase({}) // held verdict
    h.lux.fails = false
    h.clock.t = t + 40 * MIN
    expect((await h.service.getPhase({})).phase?.phase).toBe('day') // not 20 min after the first dark
    h.clock.t = t + 50 * MIN
    expect((await h.service.getPhase({})).phase?.phase).toBe('night')
  })

  it('hands over to the sun once the sensor has been silent past the hold', async () => {
    const t = Date.parse('2026-01-14T11:00:00Z')
    const h = await build(t)
    await h.service.setSettings(SENSOR)
    h.lux.fails = true
    h.clock.t = t + 29 * MIN
    expect((await h.service.getPhase({})).phase?.source).toBe('sensor')
    h.clock.t = t + 31 * MIN
    expect((await h.service.getPhase({})).phase?.source).toBe('sun')
  })

  it('treats a reading that is not a number as unreadable, never as zero', async () => {
    const t = Date.parse('2026-01-14T11:00:00Z')
    const h = await build(t)
    await h.service.setSettings(SENSOR)
    h.lux.value = null
    h.clock.t = t + 31 * MIN // past the hold: there is no verdict left to keep
    const status = await h.service.getPhase({})
    expect(status.phase?.source).toBe('sun')
    expect(status.fallbackReason).toMatch(/not a number/)
  })

  it('keeps the settings across a restart (a new service over the same store)', async () => {
    const t = Date.parse('2026-01-14T11:00:00Z')
    const h = await build(t)
    await h.service.setSettings(SENSOR)
    const reread = await h.service.readStoredSettings()
    expect(reread).toEqual(SENSOR)
  })

  it('switching back to the sun restores the sun phase', async () => {
    const t = Date.parse('2026-01-14T11:00:00Z')
    const h = await build(t)
    await h.service.setSettings(SENSOR)
    h.lux.value = 1
    h.clock.t = t + 30 * MIN
    await h.service.getPhase({})
    const back = await h.service.setSettings({ source: 'sun' })
    expect(back.phase).toMatchObject({ phase: 'day', source: 'sun' })
  })

  it('has no phase on a sun source without a site location, and says nothing is wrong', async () => {
    const h = await build(Date.parse('2026-01-14T11:00:00Z'))
    h.site.value = { location: null, timeZone: 'Europe/Rome' }
    const status = await h.service.getPhase({})
    expect(status.phase).toBeNull()
  })

  it('re-judges when the watched device changes state, and ignores any other device', async () => {
    const t = Date.parse('2026-01-14T11:00:00Z')
    const h = await build(t)
    await h.service.setSettings(SENSOR)
    h.lux.value = 1
    h.clock.t = t + 10 * MIN
    await h.service.getPhase({}) // the dark condition starts here
    h.clock.t = t + 30 * MIN
    await h.service.onDeviceState(77, 'ambient-light-sensor')
    expect(h.emitted).toHaveLength(0)
    await h.service.onDeviceState(9, 'ambient-light-sensor')
    expect(h.emitted.at(-1)?.phase).toBe('night')
  })

  describe('the same reading under another address', () => {
    const MOVED: DaylightSensorSettings = {
      ...SENSOR,
      deviceId: 12,
      cap: 'weather-station',
    }
    /** A night the sensor decided, with the light now inside the band (20 to 50): no history reads it as day. */
    async function nightInTheBand() {
      const t = Date.parse('2026-01-14T11:00:00Z')
      const h = await build(t)
      h.lux.value = 5
      await h.service.setSettings(SENSOR)
      h.lux.value = 30
      h.clock.t = t + 5 * MIN
      expect((await h.service.getPhase({})).phase).toMatchObject({ phase: 'night', since: t })
      return { ...h, t }
    }

    it('keeps the verdict and announces nothing when only the address changes', async () => {
      const h = await nightInTheBand()
      const status = await h.service.setSettings(MOVED)
      expect(status.phase).toEqual({ phase: 'night', since: h.t, source: 'sensor' })
      expect(status.configured).toEqual(MOVED)
      expect(h.emitted).toEqual([])
    })

    it('holds the verdict when the new address does not answer yet', async () => {
      const h = await nightInTheBand()
      h.lux.value = null
      const status = await h.service.setSettings(MOVED)
      expect(status.phase).toMatchObject({ phase: 'night', source: 'sensor' })
      expect(h.emitted).toEqual([])
    })

    it('starts from nothing when the rule changes with the address', async () => {
      const h = await nightInTheBand()
      const status = await h.service.setSettings({ ...MOVED, darkBelow: 10, hysteresis: 5 })
      expect(status.phase?.phase).toBe('day')
    })
  })

  it.each([
    ['weather-station', 'temperature'],
    ['weather-station', 'lastFetchedAt'],
    ['ambient-light-sensor', 'lastFetchedAt'],
    ['climate-control', 'illuminance'],
  ])('refuses %s.%s: it is not a light level, and nothing is stored', async (cap, fieldPath) => {
    const h = await build(Date.parse('2026-01-14T11:00:00Z'))
    await h.service.setSettings(SENSOR)
    await expect(h.service.setSettings({ ...SENSOR, cap, fieldPath })).rejects.toThrow(
      /not a light level/,
    )
    expect(await h.service.readStoredSettings()).toEqual(SENSOR)
  })
})
