/**
 * The notification centre moves its references of one device onto another
 * (planning#1204): through its own stores, each row re-read fresh, lists
 * deduplicated, a scoped rule never widened.
 */
import { describe, expect, it } from 'vitest'
import { planDeviceRepoint } from '../device-repoint.js'
import { rule, snapshot, summary, timelapse } from './device-prune-fixtures.js'
import { makePruneHarness } from './device-prune-harness.js'

const FROM = 102
const TO = 101
const OTHER = 103
const OWNER = 'notification-center'

describe('planDeviceRepoint', () => {
  it('replaces the id in place, and merges when the target is already listed', () => {
    const plan = planDeviceRepoint(
      snapshot({
        rules: [
          rule('a', { conditions: { devices: [OTHER, FROM] } }),
          rule('b', { conditions: { devices: [TO, FROM] } }),
          rule('c', { conditions: { devices: [OTHER] } }),
        ],
        timelapse: [timelapse('t', { deviceIds: [FROM] })],
        summary: [summary('s', { deviceIds: [FROM, TO] })],
        mutedDeviceIds: [FROM],
      }),
      FROM,
      TO,
    )
    expect(plan.rules.map((r) => [r.ruleId, r.patch.conditions?.devices])).toEqual([
      ['a', [OTHER, TO]],
      ['b', [TO]],
    ])
    expect(plan.timelapse[0]?.patch.deviceIds).toEqual([TO])
    expect(plan.summary[0]?.patch.deviceIds).toEqual([TO])
    expect(plan.moveMute).toBe(true)
  })

  it('a second plan over the result is empty', () => {
    const plan = planDeviceRepoint(
      snapshot({ rules: [rule('a', { conditions: { devices: [OTHER, TO] } })] }),
      FROM,
      TO,
    )
    expect(plan.rules).toEqual([])
    expect(plan.moveMute).toBe(false)
  })
})

describe('NcDeletedSubjectPruner.repointDeviceReferences', () => {
  it('writes the rules and moves the mute; a dry run writes nothing', async () => {
    const h = await makePruneHarness()
    await Promise.all([h.rules.load(), h.timelapse.load(), h.summary.load(), h.mutes.load()])
    const created = await h.rules.create(
      rule('x', { conditions: { devices: [OTHER, FROM] } }),
      'admin',
    )
    await h.mutes.setMuted(FROM, true)
    const before = h.writes()
    const dry = await h.pruner.repointDeviceReferences(FROM, TO, true, OWNER)
    expect(dry.map((r) => r.outcome)).toEqual(['would-repoint', 'would-repoint'])
    expect(h.writes()).toBe(before)
    // A dry run is never logged as a re-point that happened.
    expect(h.lines.filter((l) => l.message.includes('re-pointed'))).toEqual([])
    expect(h.lines.some((l) => l.level === 'debug' && l.message.includes('would re-point'))).toBe(
      true,
    )

    const done = await h.pruner.repointDeviceReferences(FROM, TO, false, OWNER)
    expect(done.map((r) => [r.kind, r.outcome]).sort()).toEqual([
      ['notification-mute', 'repointed'],
      ['notification-rule', 'repointed'],
    ])
    expect(
      h.lines.filter((l) => l.level === 'info' && l.message.includes('re-pointed')),
    ).toHaveLength(2)
    expect(h.rules.get(created.id)?.conditions.devices).toEqual([OTHER, TO])
    expect(h.mutes.isMuted(FROM)).toBe(false)
    expect(h.mutes.isMuted(TO)).toBe(true)
    expect(await h.pruner.repointDeviceReferences(FROM, TO, false, OWNER)).toEqual([])
  })

  it('a selection moves only the references it accepts', async () => {
    const h = await makePruneHarness()
    await Promise.all([h.rules.load(), h.timelapse.load(), h.summary.load(), h.mutes.load()])
    const child = await h.rules.create(rule('x', { conditions: { devices: [FROM] } }), 'admin')
    const own = await h.rules.create(rule('y', { conditions: { devices: [FROM] } }), 'admin')
    await h.mutes.setMuted(FROM, true)
    const done = await h.pruner.repointDeviceReferences(
      FROM,
      TO,
      false,
      OWNER,
      (ref) => ref.refId === child.id,
    )
    expect(done.map((r) => r.refId)).toEqual([child.id])
    expect(h.rules.get(child.id)?.conditions.devices).toEqual([TO])
    expect(h.rules.get(own.id)?.conditions.devices).toEqual([FROM])
    expect(h.mutes.isMuted(FROM)).toBe(true)
  })
})
