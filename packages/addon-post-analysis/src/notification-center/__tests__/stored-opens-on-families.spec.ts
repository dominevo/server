/**
 * planning#1715: a stored override that says an `opensOn` this version does not know (a later
 * version wrote it) reads as no choice, and the rule keeps firing. One case per rule family whose
 * schema is declared in this addon; what a person SAVES is still judged strictly.
 */
import { describe, expect, it } from 'vitest'
import {
  NcCalendarEventsRuleInputSchema,
  NcCalendarEventsRuleSchema,
} from '../calendar-events/calendar-events-rule.js'
import {
  NcDeviceReportRuleInputSchema,
  NcDeviceReportRuleSchema,
} from '../device-report/device-report-rule.js'
import { NcSummaryRuleInputSchema, NcSummaryRuleSchema } from '../summary/summary-rule.js'

const schedule = { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] }
const common = {
  name: 'Morning',
  targets: [{ targetId: 'phone' }],
  targetOverrides: { phone: { priority: 4, opensOn: 'hologram' } },
}
const stamps = { id: 'r1', createdBy: 'admin', createdAt: 1, updatedAt: 2 }

const FAMILIES = [
  [
    'summary',
    NcSummaryRuleInputSchema,
    NcSummaryRuleSchema,
    { ...common, deviceIds: [101], window: { kind: 'schedule', schedule } },
  ],
  [
    'calendar events',
    NcCalendarEventsRuleInputSchema,
    NcCalendarEventsRuleSchema,
    { ...common, schedule },
  ],
  [
    'device report',
    NcDeviceReportRuleInputSchema,
    NcDeviceReportRuleSchema,
    { ...common, schedule, deviceId: 7 },
  ],
] as const

describe.each(
  FAMILIES,
)('a %s rule with an unknown opensOn on one target', (_family, input, stored, rule) => {
  it('is read when stored, without the choice and with the rest', () => {
    const read = stored.parse({ ...rule, ...stamps })
    expect(read.targetOverrides?.['phone']?.priority).toBe(4)
    expect(read.targetOverrides?.['phone']?.opensOn).toBeUndefined()
  })

  it('is refused when a person saves it, for that field alone', () => {
    const issues = input.safeParse(rule).error?.issues
    expect(issues?.map((issue) => issue.path.join('.'))).toEqual(['targetOverrides.phone.opensOn'])
  })
})
