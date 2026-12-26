/**
 * What the Alarm page makes of an arm that armed nothing (planning#1622). The page's schema is a
 * hand-kept mirror of the hub's own, so every outcome the hub can answer is parsed here too: a
 * missing one shows a parse error instead of the reason.
 */
import { describe, expect, it } from 'vitest'
import { NcAlarmArmOutcomeSchema as HubArmOutcomeSchema } from '../../../notification-center/alarm/alarm-arm-guard.js'
import { alarmPanelModel } from '../alarm-panel-model.js'
import { type NcAlarmArmOutcome, NcAlarmArmOutcomeSchema } from '../alarm-wire.js'

const OUTCOMES = [
  { outcome: 'armed', excluded: [] },
  { outcome: 'arming', excluded: [] },
  { outcome: 'refused', refusalId: 'r1', blocking: [] },
  { outcome: 'rejected', reason: 'stale' },
  { outcome: 'outside-schedule' },
] as const

const modelAfter = (lastOutcome: NcAlarmArmOutcome) =>
  alarmPanelModel({ live: null, liveAt: null, lastOutcome, lastOutcomeAt: 1 })

describe('an arm outcome on the Alarm page', () => {
  it.each(OUTCOMES)('reads $outcome as the hub wrote it', (outcome) => {
    expect(NcAlarmArmOutcomeSchema.parse(HubArmOutcomeSchema.parse(outcome))).toEqual(outcome)
  })

  it('a mode outside its schedule is a line of its own, not a refusal nor a rejected Arm anyway', () => {
    expect(modelAfter({ outcome: 'outside-schedule' })).toMatchObject({
      outsideSchedule: true,
      refusal: null,
      rejected: null,
    })
    expect(modelAfter({ outcome: 'rejected', reason: 'stale' }).outsideSchedule).toBe(false)
  })
})
