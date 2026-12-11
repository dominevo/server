/**
 * A rule schedule that names a season or a holiday (planning#1137): the `modes` clause gates the
 * send through the SAME evaluation the notification centre runs, with the site the centre caches.
 */
import type { NcRule, SiteModesReading } from '@dominevo/types'
import { NcRuleInputSchema, NcRuleSchema, zoneOnlySite } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import type { IScopedLogger, SiteReading } from '@dominevo/types'
import type { OccupancyEdge } from '../occupancy-watcher.js'
import { ScheduleSiteCache } from '../schedule-site.js'
import { evaluateRule, siteOption, subjectFromOccupancyEvent } from '../rule-engine.js'

const WED_NOON = Date.UTC(2026, 6, 22, 12, 0, 0)
const ALL_WEEK = [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 1439 }]

function makeRule(schedule: Record<string, unknown>): NcRule {
  const input = NcRuleInputSchema.parse({
    name: 'modes rule',
    delivery: 'device-event',
    targets: [{ targetId: 't1' }],
    conditions: { occupancy: { op: 'became-occupied', count: 2 } },
    schedule,
  })
  return NcRuleSchema.parse({
    ...input,
    id: 'rule-1',
    createdBy: 'admin-user',
    createdAt: 1_000,
    updatedAt: 1_000,
  })
}

const edge: OccupancyEdge = {
  deviceId: 104,
  count: 2,
  previousCount: 0,
  occupied: true,
  threshold: 2,
  timestamp: WED_NOON,
}

const modes = (season: 'summer' | 'winter', holiday: boolean): SiteModesReading => ({
  season,
  holiday,
  nextChangeAtMs: null,
})
const siteOf = (m: SiteModesReading) => ({ ...zoneOnlySite('UTC'), modes: m })

const logger: IScopedLogger = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
  child: () => logger,
  withTags: () => logger,
}

describe('a rule schedule with a modes clause', () => {
  const rule = makeRule({
    timezone: 'UTC',
    windows: ALL_WEEK,
    modes: { season: 'winter', holiday: false },
  })
  const subject = () => subjectFromOccupancyEvent(edge)

  it('sends in winter outside a holiday and is refused in summer or on a holiday', () => {
    const run = (m: SiteModesReading) =>
      evaluateRule(rule, subject(), undefined, undefined, undefined, siteOption(siteOf(m)))
    expect(run(modes('winter', false))).toMatchObject({ matched: true })
    expect(run(modes('summer', false)).failedCondition).toBe('schedule')
    expect(run(modes('winter', true)).failedCondition).toBe('schedule')
  })

  it('is refused (never guessed) when the centre holds no modes reading', () => {
    expect(evaluateRule(rule, subject()).failedCondition).toBe('schedule')
  })
})

describe('the centre site cache carries the modes', () => {
  const NO_LOCATION: SiteReading = { location: null, timeZone: 'Europe/Rome' }

  it('serves a zone-only site with the modes when the site has no location', async () => {
    const cache = new ScheduleSiteCache(
      async () => NO_LOCATION,
      logger,
      async () => modes('winter', true),
    )
    await cache.refresh()
    expect(cache.current()?.modes).toEqual(modes('winter', true))
    expect(cache.current()?.zoneOnly).toBe(true)
  })

  it('keeps no site at all while neither location nor modes were read (clock fallback as before)', async () => {
    const cache = new ScheduleSiteCache(async () => NO_LOCATION, logger)
    await cache.refresh()
    expect(cache.current()).toBeUndefined()
  })

  it('a failed modes read keeps the last reading, and a never-read one is logged', async () => {
    let fail = false
    const cache = new ScheduleSiteCache(
      async () => NO_LOCATION,
      logger,
      async () => {
        if (fail) throw new Error('hub busy')
        return modes('winter', false)
      },
    )
    fail = true
    await cache.refresh()
    expect(cache.current()).toBeUndefined()
    expect(logger.warn).toHaveBeenCalledWith(
      expect.stringContaining('site modes unreadable'),
      expect.anything(),
    )
    fail = false
    await cache.refresh()
    fail = true
    await cache.refresh()
    expect(cache.current()?.modes?.season).toBe('winter')
  })
})
