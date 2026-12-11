/**
 * A schedule that names a season or a holiday (planning#1137) must be judged WITH the site modes by
 * every path that judges a schedule — not only the plain evaluation: the grouped evaluation, a
 * target's own schedule, a state summary's slots, the window finders the digest producers read.
 */
import {
  NcRuleInputSchema,
  NcRuleSchema,
  scheduleForSendTimes,
  zoneOnlySite,
  type NcRule,
  type NcSchedule,
  type SiteModesReading,
  type TimeSite,
} from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { makeSilentLogger } from '../../pipeline-analytics/__tests__/test-helpers.js'
import { evaluateGrouped, type RuleActionDispatchHost } from '../rule-action-dispatch.js'
import { subjectFromOccupancyEvent } from '../rule-engine.js'
import { decideStateSummary } from '../state-summary/state-summary-window.js'
import { targetsInSchedule } from '../target-settings.js'
import { findLastClosedWindow, findNextWindowOpen } from '../timelapse/window-bounds.js'

const HOUR = 3_600_000
const WED_NOON = Date.UTC(2026, 6, 22, 12, 0, 0)
const ALL_WEEK = [{ days: [0, 1, 2, 3, 4, 5, 6], startMinute: 0, endMinute: 1439 }]

const modes = (holiday: boolean): SiteModesReading => ({
  season: 'summer',
  holiday,
  nextChangeAtMs: null,
})
const siteOf = (holiday: boolean): TimeSite => ({ ...zoneOnlySite('UTC'), modes: modes(holiday) })
const NOT_HOLIDAY = { holiday: false }

describe('the grouped evaluation reads the site modes', () => {
  const rule: NcRule = NcRuleSchema.parse({
    ...NcRuleInputSchema.parse({
      name: 'grouped',
      delivery: 'device-event',
      targets: [{ targetId: 't1' }],
      conditions: { occupancy: { op: 'became-occupied', count: 2 } },
      schedule: { windows: ALL_WEEK, timezone: 'UTC', modes: NOT_HOLIDAY },
    }),
    id: 'rule-1',
    createdBy: 'admin-user',
    createdAt: 1_000,
    updatedAt: 1_000,
  })
  const subject = subjectFromOccupancyEvent({
    deviceId: 104,
    count: 2,
    previousCount: 0,
    occupied: true,
    threshold: 2,
    timestamp: WED_NOON,
  })
  const hostWith = (site: TimeSite | undefined): RuleActionDispatchHost => ({
    ...Object.create(null),
    actionStepsOf: () => [],
    deviceStateLookup: () => () => undefined,
    deviceStates: new Map(),
    zoneOwners: new Map(),
    sceneStates: new Map(),
    ...(site !== undefined ? { scheduleSite: () => site } : {}),
  })

  it('matches on a working day and fails the schedule on a holiday', () => {
    expect(evaluateGrouped(hostWith(siteOf(false)), rule, subject, false).matched).toBe(true)
    const holiday = evaluateGrouped(hostWith(siteOf(true)), rule, subject, false)
    expect(holiday.matched).toBe(false)
    expect(holiday.failedCondition).toBe('schedule')
  })
})

describe('a target override schedule reads the site modes', () => {
  const schedule: NcSchedule = { windows: ALL_WEEK, timezone: 'UTC', modes: NOT_HOLIDAY }
  const rule = { id: 'r', name: 'rule', priority: 3, targetOverrides: { echo: { schedule } } }
  const targets = [{ targetId: 'phone' }, { targetId: 'echo' }]

  it('keeps the target on a working day, skips it on a holiday, and says when the modes are unread', () => {
    const logger = makeSilentLogger()
    const info = vi.spyOn(logger, 'info')
    expect(targetsInSchedule(logger, rule, targets, WED_NOON, 1, siteOf(false))).toHaveLength(2)
    expect(targetsInSchedule(logger, rule, targets, WED_NOON, 1, siteOf(true))).toEqual([
      { targetId: 'phone' },
    ])
    expect(targetsInSchedule(logger, rule, targets, WED_NOON, 1, undefined)).toEqual([
      { targetId: 'phone' },
    ])
    expect(info).toHaveBeenLastCalledWith(
      'notification target skipped: outside its own schedule',
      expect.objectContaining({ meta: expect.objectContaining({ siteModesUnread: true }) }),
    )
  })
})

describe('a state summary skips the slots of a holiday', () => {
  const at0800 = Date.UTC(2026, 8, 25, 8, 0)
  const schedule: NcSchedule = {
    ...scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 8 * 60 }], 'UTC'),
    modes: NOT_HOLIDAY,
  }
  const input = { schedule, nowMs: at0800 + 30_000, floorMs: at0800 - 10 * HOUR }

  it('sends on a working day and stays idle on a holiday', () => {
    expect(decideStateSummary({ ...input, site: siteOf(false) }).kind).toBe('send')
    expect(decideStateSummary({ ...input, site: siteOf(true) })).toEqual({ kind: 'idle' })
  })
})

describe('the window finders read the site modes', () => {
  const at0800 = Date.UTC(2026, 8, 25, 8, 0)
  const schedule: NcSchedule = {
    ...scheduleForSendTimes([{ days: [0, 1, 2, 3, 4, 5, 6], minute: 8 * 60 }], 'UTC'),
    modes: NOT_HOLIDAY,
  }
  const closed = { schedule, nowMs: at0800 + 5 * 60_000, lookbackMs: 6 * HOUR }

  it('a close is found on a working day and not on a holiday', () => {
    expect(findLastClosedWindow({ ...closed, site: siteOf(false) })?.endMs).toBe(at0800)
    expect(findLastClosedWindow({ ...closed, site: siteOf(true) })).toBeNull()
  })

  it('the next opening is found on a working day and not on a holiday', () => {
    const next = { schedule, nowMs: at0800 - 6 * HOUR, lookaheadMs: 7 * HOUR }
    expect(findNextWindowOpen({ ...next, site: siteOf(false) })).not.toBeNull()
    expect(findNextWindowOpen({ ...next, site: siteOf(true) })).toBeNull()
  })
})
