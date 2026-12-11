import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SITE_MODES_SETTINGS,
  type SiteModesReading,
  type SiteModesSettings,
  SiteModesSettingsSchema,
  resolveSiteModes,
  sameSiteModes,
  siteWithModes,
} from '../site-modes.js'
import { type TimeSite, zoneOnlySite } from '../time-spec.js'
import { TimeWindowSchema, isWithinTimeWindow, judgeTimeWindow } from '../time-window.js'
import { isScheduleActive, scheduleNamesUnreadModes } from '../../notification/schedule.js'
import type { NcSchedule } from '../../capabilities/notification-rules.cap.js'

const ZONE = 'Europe/Rome'
const at = (iso: string): number => Date.parse(iso)
const ALL_DAYS = [0, 1, 2, 3, 4, 5, 6]

const SEASON_SCHEDULE = {
  source: 'schedule',
  summerStarts: '04-01',
  winterStarts: '10-15',
} as const

function settings(over: Partial<SiteModesSettings>): SiteModesSettings {
  return { ...DEFAULT_SITE_MODES_SETTINGS, ...over }
}

function siteWith(modes: Pick<SiteModesReading, 'season' | 'holiday'> | undefined): TimeSite {
  return modes === undefined
    ? zoneOnlySite(ZONE)
    : { ...zoneOnlySite(ZONE), modes: { ...modes, nextChangeAtMs: null } }
}

describe('the season schedule', () => {
  const season = (iso: string, over?: Partial<SiteModesSettings>) =>
    resolveSiteModes(settings({ season: SEASON_SCHEDULE, ...over }), at(iso), ZONE).modes.season

  it('is summer from its start date and winter from the winter start (boundary flip)', () => {
    expect(season('2026-03-31T10:00:00Z')).toBe('winter')
    expect(season('2026-04-01T10:00:00Z')).toBe('summer')
    expect(season('2026-10-14T10:00:00Z')).toBe('summer')
    expect(season('2026-10-15T10:00:00Z')).toBe('winter')
  })

  it('wraps the year for a southern schedule (summer starts after winter)', () => {
    const south = settings({
      season: { source: 'schedule', summerStarts: '11-01', winterStarts: '05-01' },
    })
    expect(resolveSiteModes(south, at('2026-12-20T10:00:00Z'), ZONE).modes.season).toBe('summer')
    expect(resolveSiteModes(south, at('2026-02-20T10:00:00Z'), ZONE).modes.season).toBe('summer')
    expect(resolveSiteModes(south, at('2026-07-20T10:00:00Z'), ZONE).modes.season).toBe('winter')
  })

  it('reports the next boundary as the start of that local day', () => {
    const status = resolveSiteModes(
      settings({ season: SEASON_SCHEDULE }),
      at('2026-03-30T10:00:00Z'),
      ZONE,
    )
    // 2026-04-01 00:00 in Rome (CEST, UTC+2) = 2026-03-31T22:00:00Z
    expect(status.modes.nextChangeAtMs).toBe(at('2026-03-31T22:00:00Z'))
  })

  it('refuses two equal start dates and an impossible date', () => {
    const bad = { ...DEFAULT_SITE_MODES_SETTINGS }
    expect(
      SiteModesSettingsSchema.safeParse({
        ...bad,
        season: { source: 'schedule', summerStarts: '04-01', winterStarts: '04-01' },
      }).success,
    ).toBe(false)
    expect(
      SiteModesSettingsSchema.safeParse({
        ...bad,
        season: { source: 'schedule', summerStarts: '02-30', winterStarts: '10-01' },
      }).success,
    ).toBe(false)
  })
})

describe('the holiday schedule', () => {
  const holiday = settings({
    holiday: { source: 'schedule', ranges: [{ from: '2026-08-10', to: '2026-08-20' }] },
  })
  const on = (iso: string): boolean => resolveSiteModes(holiday, at(iso), ZONE).modes.holiday

  it('is on inside a range, both ends included, and off outside', () => {
    expect(on('2026-08-09T12:00:00Z')).toBe(false)
    expect(on('2026-08-10T12:00:00Z')).toBe(true)
    expect(on('2026-08-20T12:00:00Z')).toBe(true)
    expect(on('2026-08-21T12:00:00Z')).toBe(false)
  })

  it('is judged on the LOCAL date: 23:30 UTC on the 20th is already the 21st in Rome', () => {
    expect(on('2026-08-20T23:30:00Z')).toBe(false)
  })

  it('names the day after the last day as its next boundary', () => {
    const status = resolveSiteModes(holiday, at('2026-08-15T12:00:00Z'), ZONE)
    expect(status.modes.nextChangeAtMs).toBe(at('2026-08-20T22:00:00Z'))
  })
})

describe('a manual override over a schedule', () => {
  const overridden = (value: 'summer' | 'winter', sinceIso: string): SiteModesSettings =>
    settings({ season: { ...SEASON_SCHEDULE, override: { value, since: at(sinceIso) } } })

  it('wins until the next schedule boundary', () => {
    const s = overridden('winter', '2026-05-10T10:00:00Z')
    const during = resolveSiteModes(s, at('2026-09-01T10:00:00Z'), ZONE)
    expect(during.modes.season).toBe('winter')
    expect(during.sources.season).toBe('override')
  })

  it('expires at the boundary: the schedule answers again from that day', () => {
    const s = overridden('winter', '2026-05-10T10:00:00Z')
    const after = resolveSiteModes(s, at('2026-10-15T10:00:00Z'), ZONE)
    expect(after.sources.season).toBe('schedule')
    expect(after.modes.season).toBe('winter')
    const again = resolveSiteModes(
      overridden('summer', '2026-05-10T10:00:00Z'),
      at('2026-10-15T10:00:00Z'),
      ZONE,
    )
    expect(again.modes.season).toBe('winter')
    expect(again.sources.season).toBe('schedule')
  })

  it('a holiday override holds until the next range edge', () => {
    const s = settings({
      holiday: {
        source: 'schedule',
        ranges: [{ from: '2026-08-10', to: '2026-08-20' }],
        override: { value: true, since: at('2026-07-01T10:00:00Z') },
      },
    })
    expect(resolveSiteModes(s, at('2026-08-01T10:00:00Z'), ZONE).modes.holiday).toBe(true)
    // the range opens on the 10th: the override is over, the schedule says on anyway
    const after = resolveSiteModes(s, at('2026-08-21T10:00:00Z'), ZONE)
    expect(after.sources.holiday).toBe('schedule')
    expect(after.modes.holiday).toBe(false)
  })
})

describe('the modes clause on a window (clause x reading x unknown)', () => {
  const summer = siteWith({ season: 'summer', holiday: false })
  const midday = at('2026-07-01T10:00:00Z')

  it('accepts a modes-only window and refuses an empty clause', () => {
    expect(TimeWindowSchema.safeParse({ modes: { season: 'summer' } }).success).toBe(true)
    expect(TimeWindowSchema.safeParse({ modes: {} }).success).toBe(false)
    expect(TimeWindowSchema.safeParse({}).success).toBe(false)
  })

  it.each([
    [{ season: 'summer' as const }, true],
    [{ season: 'winter' as const }, false],
    [{ holiday: false }, true],
    [{ holiday: true }, false],
    [{ season: 'summer' as const, holiday: true }, false],
    [{ season: 'summer' as const, holiday: false }, true],
  ])('a modes-only window %j on summer/not-holiday is %s', (modes, inside) => {
    expect(isWithinTimeWindow({ modes }, midday, summer)).toBe(inside)
  })

  it('ANDs the clause after the window itself', () => {
    const morning = {
      between: {
        from: { kind: 'clock' as const, hh: 8, mm: 0 },
        to: { kind: 'clock' as const, hh: 9, mm: 0 },
      },
    }
    expect(
      isWithinTimeWindow(
        { ...morning, modes: { season: 'summer' } },
        at('2026-07-01T06:30:00Z'),
        summer,
      ),
    ).toBe(true)
    expect(
      isWithinTimeWindow(
        { ...morning, modes: { season: 'winter' } },
        at('2026-07-01T06:30:00Z'),
        summer,
      ),
    ).toBe(false)
    expect(isWithinTimeWindow({ ...morning, modes: { season: 'summer' } }, midday, summer)).toBe(
      false,
    )
  })

  it('is unknown, never inside, when the site carries no modes reading', () => {
    const judged = judgeTimeWindow({ modes: { holiday: true } }, midday, siteWith(undefined))
    expect(judged.unknown).toBe(true)
    expect(judged.inside).toBe(false)
  })

  it('a window naming no mode ignores a missing reading', () => {
    expect(judgeTimeWindow({ days: ['wed'] }, midday, siteWith(undefined)).unknown).toBe(false)
  })

  it('wakes at the modes boundary when the window has no clock boundary of its own', () => {
    const boundary = at('2026-10-14T22:00:00Z')
    const site: TimeSite = {
      ...zoneOnlySite(ZONE),
      modes: { season: 'summer', holiday: false, nextChangeAtMs: boundary },
    }
    const judged = judgeTimeWindow(
      { modes: { season: 'summer' } },
      at('2026-10-01T10:00:00Z'),
      site,
    )
    expect(judged.nextChangeAtMs).toBeLessThanOrEqual(boundary)
    expect(judged.nextChangeAtMs).not.toBeNull()
  })
})

describe('an NC schedule with a modes clause', () => {
  const allWeek: NcSchedule['windows'] = [{ days: ALL_DAYS, startMinute: 0, endMinute: 1439 }]
  const noon = at('2026-07-01T10:00:00Z')
  const winterSite = siteWith({ season: 'winter', holiday: false })
  const summerSite = siteWith({ season: 'summer', holiday: false })

  it('gates on the season: the same windows pass in summer and are refused in winter', () => {
    const schedule: NcSchedule = { windows: allWeek, timezone: ZONE, modes: { season: 'summer' } }
    expect(isScheduleActive(schedule, noon, summerSite)).toBe(true)
    expect(isScheduleActive(schedule, noon, winterSite)).toBe(false)
  })

  it('is ANDed AFTER the invert: invert flips the windows only', () => {
    const schedule: NcSchedule = {
      windows: allWeek,
      timezone: ZONE,
      invert: true,
      modes: { season: 'summer' },
    }
    // windows cover the whole week, inverted they never pass whatever the season is
    expect(isScheduleActive(schedule, noon, summerSite)).toBe(false)
    const open: NcSchedule = {
      windows: [{ days: [1], startMinute: 0, endMinute: 10 }],
      timezone: ZONE,
      invert: true,
      modes: { season: 'summer' },
    }
    expect(isScheduleActive(open, noon, summerSite)).toBe(true)
    expect(isScheduleActive(open, noon, winterSite)).toBe(false)
  })

  it('a schedule naming a mode nobody read is inactive, and the caller can tell', () => {
    const schedule: NcSchedule = { windows: allWeek, timezone: ZONE, modes: { holiday: true } }
    expect(isScheduleActive(schedule, noon, undefined)).toBe(false)
    expect(scheduleNamesUnreadModes(schedule, undefined)).toBe(true)
    expect(scheduleNamesUnreadModes(schedule, summerSite)).toBe(false)
    expect(scheduleNamesUnreadModes({ windows: allWeek }, undefined)).toBe(false)
  })
})

describe('siteWithModes and sameSiteModes', () => {
  it('attaches the reading and leaves the site alone without one', () => {
    const base = zoneOnlySite(ZONE)
    expect(siteWithModes(base, null)).toBe(base)
    const status = resolveSiteModes(DEFAULT_SITE_MODES_SETTINGS, at('2026-07-01T10:00:00Z'), ZONE)
    expect(siteWithModes(base, status).modes).toEqual(status.modes)
  })

  it('compares values, not the next boundary', () => {
    const a: SiteModesReading = { season: 'summer', holiday: false, nextChangeAtMs: 1 }
    expect(sameSiteModes(a, { ...a, nextChangeAtMs: 2 })).toBe(true)
    expect(sameSiteModes(a, { ...a, holiday: true })).toBe(false)
    expect(sameSiteModes(null, null)).toBe(true)
  })
})
