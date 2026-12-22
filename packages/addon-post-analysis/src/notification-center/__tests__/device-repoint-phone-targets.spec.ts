/**
 * A phone that is merged into another (planning#1301): every rule, timelapse, summary and alarm
 * announce list that names the removed phone's app target names the survivor's, once, and a
 * second plan over the result moves nothing. Without it the target prune would drop the removed
 * phone from the rule the moment it goes.
 */
import { appTargetId } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { planDeviceRepoint } from '../device-repoint.js'
import { rule, snapshot, summary, timelapse } from './device-prune-fixtures.js'

const FROM = 6612
const TO = 6323
const FROM_TARGET = appTargetId(FROM)
const TO_TARGET = appTargetId(TO)
const OTHER_TARGET = appTargetId(7001)

describe('planDeviceRepoint, the app target of a merged phone', () => {
  it('replaces the target in place and carries its params and per-target settings', () => {
    const plan = planDeviceRepoint(
      snapshot({
        rules: [
          rule('a', {
            targets: [
              { targetId: OTHER_TARGET },
              { targetId: FROM_TARGET, params: { sound: 'x' } },
            ],
            targetOverrides: { [FROM_TARGET]: { priority: 4 } },
            disabledTargetIds: [FROM_TARGET],
          }),
        ],
      }),
      FROM,
      TO,
    )
    const edit = plan.rules[0]
    expect(edit?.patch.targets).toEqual([
      { targetId: OTHER_TARGET },
      { targetId: TO_TARGET, params: { sound: 'x' } },
    ])
    expect(edit?.patch.targetOverrides).toEqual({ [TO_TARGET]: { priority: 4 } })
    expect(edit?.patch.disabledTargetIds).toEqual([TO_TARGET])
    expect(edit?.notes.map((n) => [n.field, n.outcome])).toEqual([
      ['targets', 'repointed'],
      ['targetOverrides', 'repointed'],
      ['disabledTargetIds', 'repointed'],
    ])
  })

  it('names the survivor once when the rule already names both, keeping the survivor settings', () => {
    const plan = planDeviceRepoint(
      snapshot({
        rules: [
          rule('a', {
            targets: [
              { targetId: FROM_TARGET },
              { targetId: TO_TARGET, params: { sound: 'kept' } },
            ],
            targetOverrides: {
              [FROM_TARGET]: { priority: 4 },
              [TO_TARGET]: { priority: 2 },
            },
            disabledTargetIds: [FROM_TARGET, TO_TARGET],
          }),
        ],
      }),
      FROM,
      TO,
    )
    const edit = plan.rules[0]
    expect(edit?.patch.targets).toEqual([{ targetId: TO_TARGET, params: { sound: 'kept' } }])
    expect(edit?.patch.targetOverrides).toEqual({ [TO_TARGET]: { priority: 2 } })
    expect(edit?.patch.disabledTargetIds).toEqual([TO_TARGET])
    expect(edit?.notes.every((n) => n.outcome === 'merged')).toBe(true)
  })

  it('moves timelapse and summary targets and the alarm announce list', () => {
    const plan = planDeviceRepoint(
      snapshot({
        timelapse: [timelapse('t', { targets: [{ targetId: FROM_TARGET }] })],
        summary: [summary('s', { targets: [{ targetId: FROM_TARGET }, { targetId: TO_TARGET }] })],
        alarm: {
          nonBlocking: [],
          blocking: [],
          secureOnArmOff: [],
          announceTargets: [OTHER_TARGET, FROM_TARGET],
          excluded: [],
        },
      }),
      FROM,
      TO,
    )
    expect(plan.timelapse[0]?.patch.targets).toEqual([{ targetId: TO_TARGET }])
    expect(plan.summary[0]?.patch.targets).toEqual([{ targetId: TO_TARGET }])
    expect(plan.alarm?.announceTargets).toEqual([OTHER_TARGET, TO_TARGET])
  })

  it('a second plan over the result is empty, and an unrelated rule is untouched', () => {
    const plan = planDeviceRepoint(
      snapshot({
        rules: [rule('a', { targets: [{ targetId: TO_TARGET }] }), rule('b')],
        timelapse: [timelapse('t', { targets: [{ targetId: TO_TARGET }] })],
        alarm: {
          nonBlocking: [],
          blocking: [],
          secureOnArmOff: [],
          announceTargets: [TO_TARGET],
          excluded: [],
        },
      }),
      FROM,
      TO,
    )
    expect(plan.rules).toEqual([])
    expect(plan.timelapse).toEqual([])
    expect(plan.alarm).toBeNull()
  })
})
