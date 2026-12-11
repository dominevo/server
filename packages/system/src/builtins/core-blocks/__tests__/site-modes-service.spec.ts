import {
  type SiteModesReading,
  type SiteReading,
  type SiteModesSettings,
  createRecordsAccess,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { makeRecordsWorld } from '../../sqlite-storage/__tests__/support/records-world.js'
import { coreBlocksRecordKinds } from '../record-kinds.js'
import { SiteModesService } from '../site-modes/site-modes-service.js'
import { recordingLogger } from './fixtures.js'

const ROME: SiteReading = {
  location: { latitude: 41.9, longitude: 12.5 },
  timeZone: 'Europe/Rome',
}
const at = (iso: string): number => Date.parse(iso)

const SCHEDULED: SiteModesSettings = {
  season: { source: 'schedule', summerStarts: '04-01', winterStarts: '10-15' },
  holiday: { source: 'schedule', ranges: [{ from: '2026-08-10', to: '2026-08-20' }] },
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
  const site: { value: SiteReading; fails: boolean } = { value: ROME, fails: false }
  const emitted: SiteModesReading[] = []
  const service = new SiteModesService({
    settings: records.kind(coreBlocksRecordKinds['site-modes-settings']),
    host: {
      readSite: async () => {
        if (site.fails) throw new Error('hub busy')
        return site.value
      },
    },
    onChange: (reading) => emitted.push(reading),
    logger: log.logger,
    now: () => clock.t,
  })
  return { service, clock, site, emitted, log }
}

describe('SiteModesService', () => {
  it('is manual summer and no holiday by default', async () => {
    const h = await build(at('2026-01-14T11:00:00Z'))
    const status = await h.service.getModes({})
    expect(status.modes).toMatchObject({ season: 'summer', holiday: false })
    expect(status.sources).toEqual({ season: 'manual', holiday: 'manual' })
  })

  it('persists the settings and announces a changed VALUE once', async () => {
    const h = await build(at('2026-01-14T11:00:00Z'))
    await h.service.getModes({}) // the baseline
    await h.service.setSettings({
      season: { source: 'manual', value: 'winter' },
      holiday: { source: 'manual', value: true },
    })
    expect(h.emitted).toHaveLength(1)
    expect(h.emitted[0]).toMatchObject({ season: 'winter', holiday: true })
    expect((await h.service.readStoredSettings())?.season).toEqual({
      source: 'manual',
      value: 'winter',
    })
    // the same settings again change no value: nothing is announced
    await h.service.setSettings({
      season: { source: 'manual', value: 'winter' },
      holiday: { source: 'manual', value: true },
    })
    expect(h.emitted).toHaveLength(1)
  })

  it('announces a change even when the very first call is the write (no baseline yet)', async () => {
    const h = await build(at('2026-01-14T11:00:00Z'))
    await h.service.setSettings({
      season: { source: 'manual', value: 'winter' },
      holiday: { source: 'manual', value: false },
    })
    expect(h.emitted).toHaveLength(1)
  })

  it('flips at the date boundary: the re-check is armed for it and announces the new season', async () => {
    const h = await build(at('2026-03-31T10:00:00Z'))
    await h.service.setSettings(SCHEDULED)
    expect((await h.service.getModes({})).modes.season).toBe('winter')
    const delay = await h.service.recheck()
    // the next boundary is 2026-04-01 00:00 Rome = 2026-03-31T22:00Z, 12 h away: the poll is sooner
    expect(delay).toBeLessThanOrEqual(5 * 60_000)
    h.emitted.length = 0
    h.clock.t = at('2026-03-31T22:00:30Z')
    await h.service.recheck()
    expect(h.emitted).toHaveLength(1)
    expect(h.emitted[0]).toMatchObject({ season: 'summer' })
  })

  it('arms the re-check AT a boundary that is closer than the poll', async () => {
    const h = await build(at('2026-03-31T21:58:00Z'))
    await h.service.setSettings(SCHEDULED)
    const delay = await h.service.recheck()
    expect(delay).toBeGreaterThan(2 * 60_000)
    expect(delay).toBeLessThan(2 * 60_000 + 5_000)
  })

  it('a manual override wins until the next boundary, then the schedule answers again', async () => {
    const h = await build(at('2026-05-10T10:00:00Z'))
    await h.service.setSettings(SCHEDULED)
    h.emitted.length = 0
    const status = await h.service.setOverride({ mode: 'season', value: 'winter' })
    expect(status.modes.season).toBe('winter')
    expect(status.sources.season).toBe('override')
    expect(h.emitted).toHaveLength(1)
    h.clock.t = at('2026-10-15T10:00:00Z')
    const after = await h.service.getModes({})
    expect(after.sources.season).toBe('schedule')
    expect(after.modes.season).toBe('winter')
    // and a value that was NOT the schedule's moves back at the boundary
    h.clock.t = at('2026-05-10T10:00:00Z')
    await h.service.setOverride({ mode: 'holiday', value: true })
    expect((await h.service.getModes({})).modes.holiday).toBe(true)
    h.clock.t = at('2026-08-10T10:00:00Z')
    expect((await h.service.getModes({})).sources.holiday).toBe('schedule')
  })

  it('clearing an override returns the schedule at once', async () => {
    const h = await build(at('2026-05-10T10:00:00Z'))
    await h.service.setSettings(SCHEDULED)
    await h.service.setOverride({ mode: 'season', value: 'winter' })
    const cleared = await h.service.setOverride({ mode: 'season', value: null })
    expect(cleared.sources.season).toBe('schedule')
    expect(cleared.modes.season).toBe('summer')
  })

  it('refuses an override over a mode set by hand', async () => {
    const h = await build(at('2026-05-10T10:00:00Z'))
    await expect(h.service.setOverride({ mode: 'season', value: 'winter' })).rejects.toThrow(
      /set by hand/,
    )
  })

  it('a site that cannot be read keeps the last zone and says so once (D49)', async () => {
    const h = await build(at('2026-03-31T21:30:00Z'))
    await h.service.setSettings(SCHEDULED)
    h.site.fails = true
    // 22:30Z is already 1 April in Rome (the zone was read while it answered); the host zone is not used
    h.clock.t = at('2026-03-31T22:30:00Z')
    expect((await h.service.getModes({})).modes.season).toBe('summer')
    await h.service.getModes({})
    expect(
      h.log.lines.filter(
        (l) => l.level === 'warn' && l.message.includes('site zone could not be read'),
      ),
    ).toHaveLength(1)
  })
})
