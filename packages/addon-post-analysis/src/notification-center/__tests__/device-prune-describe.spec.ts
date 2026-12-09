/**
 * `NcDeletedSubjectPruner.describeDeviceUse` — the read half of "what uses
 * device D" over the real stores. An unread store is unknown, never "unused".
 */
import { NcRuleInputSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { describeNcDeviceUse } from '../device-use.js'
import { makePruneHarness } from './device-prune-harness.js'
import { snapshot } from './device-prune-fixtures.js'

const DEAD = 102
const LIVE = 101
const OWNER = 'pipeline-analytics'

describe('describeDeviceUse over the real stores', () => {
  it('names every store that has not been read, and answers nothing else', async () => {
    const h = await makePruneHarness()
    await h.rules.load()
    expect(() => h.pruner.describeDeviceUse(DEAD, OWNER)).toThrow(
      /timelapse rules, summary rules, device mutes not loaded/,
    )
  })

  it('once every store is loaded it reports the rule and the mute that name the device', async () => {
    const h = await makePruneHarness()
    await Promise.all([h.rules.load(), h.timelapse.load(), h.summary.load(), h.mutes.load()])
    await h.rules.create(
      NcRuleInputSchema.parse({
        name: 'Porch',
        delivery: 'immediate',
        targets: [{ targetId: 't-1' }],
        conditions: { devices: [LIVE, DEAD] },
      }),
      'admin',
    )
    await h.mutes.setMuted(DEAD, true)

    const refs = h.pruner.describeDeviceUse(DEAD, OWNER)

    expect(refs.map((r) => [r.kind, r.label, r.effect]).sort()).toEqual(
      [
        ['notification-mute', 'Notifications muted for this device', 'deleted-with-device'],
        ['notification-rule', 'Porch', 'rewritten'],
      ].sort(),
    )
    expect(h.pruner.describeDeviceUse(555, OWNER)).toEqual([])
  })
})

describe('describeNcDeviceUse — the alarm panel', () => {
  it('reports the alarm-panel lists that name the device when the node serves the panel', () => {
    const refs = describeNcDeviceUse(
      snapshot({
        alarm: {
          nonBlocking: [],
          blocking: [],
          secureOnArmOff: [],
          announceTargets: [],
          excluded: [DEAD],
        },
      }),
      DEAD,
      OWNER,
    )
    expect(refs).toEqual([expect.objectContaining({ refId: 'alarm-panel', effect: 'rewritten' })])
  })
})
