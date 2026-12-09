/**
 * `describeNcDeviceUse` — what the notification centre would do to the rules
 * and the mute that name a device, taken from the same planner the prune runs.
 */
import { describe, expect, it } from 'vitest'
import { describeNcDeviceUse } from '../device-use.js'
import { rule, snapshot, summary, timelapse } from './device-prune-fixtures.js'

const DEAD = 102
const LIVE = 101
const OWNER = 'pipeline-analytics'

describe('describeNcDeviceUse', () => {
  it('a rule with other devices left is rewritten; its sibling that never named the device is absent', () => {
    const refs = describeNcDeviceUse(
      snapshot({
        rules: [
          rule('r1', { conditions: { devices: [LIVE, DEAD] } }),
          rule('r2', { conditions: { devices: [LIVE] } }),
        ],
      }),
      DEAD,
      OWNER,
    )
    expect(refs).toEqual([
      {
        kind: 'notification-rule',
        owner: OWNER,
        refId: 'r1',
        label: 'rule r1',
        effect: 'rewritten',
      },
    ])
  })

  it('the last id of a rule disables it: still rewritten, never silently widened', () => {
    const refs = describeNcDeviceUse(
      snapshot({ rules: [rule('r1', { conditions: { devices: [DEAD] } })] }),
      DEAD,
      OWNER,
    )
    expect(refs.map((r) => [r.refId, r.effect])).toEqual([['r1', 'rewritten']])
  })

  it('an already-disabled rule keeping its last id changes nothing: dropped', () => {
    const refs = describeNcDeviceUse(
      snapshot({ rules: [rule('r1', { enabled: false, conditions: { devices: [DEAD] } })] }),
      DEAD,
      OWNER,
    )
    expect(refs.map((r) => [r.refId, r.effect])).toEqual([['r1', 'dropped']])
  })

  it('timelapse and summary rules are reported, and a device mute is deleted with the device', () => {
    const refs = describeNcDeviceUse(
      snapshot({
        timelapse: [timelapse('tl', { deviceIds: [LIVE, DEAD] })],
        summary: [summary('sm', { deviceIds: [LIVE, DEAD] })],
        mutedDeviceIds: [DEAD, LIVE],
      }),
      DEAD,
      OWNER,
    )
    expect(refs.map((r) => [r.kind, r.refId, r.effect]).sort()).toEqual(
      [
        ['notification-mute', String(DEAD), 'deleted-with-device'],
        ['notification-rule', 'sm', 'rewritten'],
        ['notification-rule', 'tl', 'rewritten'],
      ].sort(),
    )
  })

  it('a device nothing names has no references', () => {
    expect(
      describeNcDeviceUse(
        snapshot({
          rules: [rule('r1', { conditions: { devices: [LIVE] } })],
          mutedDeviceIds: [LIVE],
        }),
        DEAD,
        OWNER,
      ),
    ).toEqual([])
  })
})
