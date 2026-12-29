/**
 * What an opened notification shows first (planning#1715): what each editor saves, and which
 * choices are possible, with the reason of the others.
 */
import { type NcRule, NcRuleSchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  buildTimelapseCreateInput,
  buildTimelapsePatch,
  parseTimelapseRules,
  timelapseClears,
  timelapseRuleToForm,
} from '../notification-timelapse.helpers'
import {
  destinationOpensOnBlocks,
  eventRuleOpensOn,
  ruleOpensOnBlocks,
  SUMMARY_OPENS_ON,
  timelapseOpensOn,
} from '../opens-on-model'
import { buildRuleClears, buildRuleInput, rulePreservedFields } from '../rule-form-save'
import { emptyRuleForm, type NcRuleFormState, ruleToForm } from '../rule-form-state'

const CAMERAS = new Set([1, 2, 3])
const ONLY = (...include: number[]): Pick<NcRuleFormState, 'deviceScope'> => ({
  deviceScope: { mode: 'only', include, exclude: [], legacyBoth: false },
})
const form = (over: Partial<NcRuleFormState> = {}): NcRuleFormState => ({
  ...emptyRuleForm('immediate'),
  ...over,
})
const stored = (over: Partial<NcRule> = {}): NcRule => ({
  ...NcRuleSchema.parse({
    id: 'r1',
    name: 'r',
    delivery: 'immediate',
    targets: [{ targetId: 'a' }],
    createdBy: 'u',
    createdAt: 1,
    updatedAt: 1,
  }),
  ...over,
})
const saveOf = (rule: NcRule, next: Partial<NcRuleFormState>) => {
  const opened = ruleToForm(rule)
  const edited = { ...opened, ...next }
  return {
    input: buildRuleInput(edited, rulePreservedFields(rule)),
    clears: buildRuleClears(edited, [], opened),
  }
}

describe('the choice of an event rule, saved', () => {
  it('is written when made', () => {
    const { input, clears } = saveOf(stored(), { opensOn: 'live' })
    expect(input.opensOn).toBe('live')
    expect(clears).not.toContain('opensOn')
  })

  it('stays absent when nobody chose, and clears nothing', () => {
    const { input, clears } = saveOf(stored(), { name: 'renamed' })
    expect(input).not.toHaveProperty('opensOn')
    expect(clears).not.toContain('opensOn')
  })

  it('is taken off by name when set back to the first attachment', () => {
    const { input, clears } = saveOf(stored({ opensOn: 'clip' }), { opensOn: undefined })
    expect(input).not.toHaveProperty('opensOn')
    expect(clears).toContain('opensOn')
  })

  it('goes with a duplicate', () => {
    const rule = stored({ opensOn: 'debug' })
    expect(buildRuleInput(ruleToForm(rule), rulePreservedFields(rule)).opensOn).toBe('debug')
  })

  it('is sent back as it came when a later hub wrote a word this page does not know', () => {
    const rule = stored()
    Object.assign(rule, { opensOn: 'hologram', targetOverrides: { a: { opensOn: 'hologram' } } })
    const { input, clears } = saveOf(rule, { name: 'renamed' })
    expect(input.opensOn).toBe('hologram')
    expect(input.targetOverrides).toEqual({ a: { opensOn: 'hologram' } })
    expect(clears).not.toContain('opensOn')
  })
})

describe('the choice of a timelapse, saved', () => {
  const wire = {
    id: 't1',
    name: 't',
    deviceIds: [1],
    schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] },
    targets: [{ targetId: 'a' }],
    createdBy: 'u',
    createdAt: 1,
    updatedAt: 1,
  }
  const read = (over: Record<string, unknown> = {}) =>
    parseTimelapseRules({ rules: [{ ...wire, ...over }] })![0]!

  it('sends only what changed, and takes it off by name', () => {
    const plain = read()
    expect(buildTimelapsePatch(timelapseRuleToForm(plain), plain)).toEqual({})
    expect(timelapseClears(timelapseRuleToForm(plain), plain)).toEqual([])
    const chosen = { ...timelapseRuleToForm(plain), opensOn: 'live' as const }
    expect(buildTimelapsePatch(chosen, plain)).toEqual({ opensOn: 'live' })
    expect(buildTimelapseCreateInput(chosen).opensOn).toBe('live')

    const clip = read({ opensOn: 'clip' })
    expect(buildTimelapsePatch(timelapseRuleToForm(clip), clip)).toEqual({})
    const back = { ...timelapseRuleToForm(clip), opensOn: undefined }
    expect(buildTimelapsePatch(back, clip)).toEqual({})
    expect(timelapseClears(back, clip)).toEqual(['opensOn'])
  })

  it('leaves a word it does not know where it is: neither sent nor cleared', () => {
    const later = read({ opensOn: 'hologram' })
    const renamed = { ...timelapseRuleToForm(later), name: 'renamed' }
    expect(buildTimelapsePatch(renamed, later)).toEqual({ name: 'renamed' })
    expect(timelapseClears(renamed, later)).toEqual([])
  })
})

describe('live: one camera', () => {
  const live = (
    over: Partial<NcRuleFormState>,
    cameras: ReadonlySet<number> | undefined = CAMERAS,
  ) => ruleOpensOnBlocks(eventRuleOpensOn(form(over), cameras), false).live

  it('is possible for a rule on one camera, and says how many there are otherwise', () => {
    expect(live(ONLY(1))).toBeUndefined()
    expect(live(ONLY(1, 2, 3))).toEqual({ reason: 'liveMany', count: 3 })
    expect(live({})).toEqual({ reason: 'liveAll' })
    expect(
      live({ deviceScope: { mode: 'except', include: [], exclude: [3], legacyBoth: false } }),
    ).toEqual({ reason: 'liveMany', count: 2 })
  })

  it('does not call a device "no camera" before the devices are known', () => {
    expect(live(ONLY(9))).toEqual({ reason: 'liveNone' })
    expect(
      ruleOpensOnBlocks(eventRuleOpensOn(form(ONLY(9)), undefined), false).live,
    ).toBeUndefined()
  })

  it('stays possible for a sensor, whose camera this form does not know', () => {
    expect(live({ ...ONLY(9), delivery: 'device-event' })).toBeUndefined()
  })

  it('reads the devices of a rule about events of the installation', () => {
    const about = (kinds: ['device-offline'] | ['alarm-triggered'], deviceIds?: number[]) =>
      live({
        delivery: 'system-event',
        conditions: { systemEvent: { kinds, ...(deviceIds ? { deviceIds } : {}) } },
      })
    expect(about(['device-offline'], [1])).toBeUndefined()
    expect(about(['device-offline'], [1, 2])).toEqual({ reason: 'liveMany', count: 2 })
    expect(about(['device-offline'])).toEqual({ reason: 'liveAll' })
    expect(about(['alarm-triggered'])).toEqual({ reason: 'liveNone' })
  })
})

describe('clip and debug tools', () => {
  it('clip needs a clip or a GIF of the rule', () => {
    const clip = (over: Partial<NcRuleFormState>) =>
      ruleOpensOnBlocks(eventRuleOpensOn(form(over), CAMERAS), false).clip
    expect(clip({})).toEqual({ reason: 'clipOff' })
    expect(clip({ mediaGif: true })).toBeUndefined()
    expect(clip({ mediaClip: true })).toBeUndefined()
    expect(
      clip({
        delivery: 'system-event',
        conditions: { systemEvent: { kinds: ['device-offline'] } },
      }),
    ).toEqual({ reason: 'clipNever' })
  })

  it('debug needs one destination that has them on, and pictures to review', () => {
    const rule = eventRuleOpensOn(form(ONLY(1)), CAMERAS)
    expect(ruleOpensOnBlocks(rule, false).debug).toEqual({ reason: 'debugRule' })
    expect(ruleOpensOnBlocks(rule, true).debug).toBeUndefined()
    const blind = eventRuleOpensOn(
      form({
        delivery: 'system-event',
        conditions: { systemEvent: { kinds: ['device-offline'] } },
      }),
      CAMERAS,
    )
    expect(ruleOpensOnBlocks(blind, true).debug).toEqual({ reason: 'debugNothing' })
  })

  it('a destination is judged on its own picture and its own debug tools', () => {
    const rule = eventRuleOpensOn(form({ ...ONLY(1), mediaClip: true }), CAMERAS)
    const of = (own: Parameters<typeof destinationOpensOnBlocks>[1]) =>
      destinationOpensOnBlocks(rule, own, undefined)
    expect(of({})).toEqual({ debug: { reason: 'debugDestination' } })
    expect(of({ debugTools: true })).toEqual({})
    expect(of({ attachment: 'clip' }).clip).toBeUndefined()
    for (const attachment of ['none', 'image', 'gif'] as const) {
      expect(of({ attachment }).clip).toEqual({ reason: 'clipDestination' })
    }
    expect(destinationOpensOnBlocks(rule, {}, ['none', 'image']).clip).toEqual({
      reason: 'clipDestination',
    })
  })

  it('a timelapse always has its video, and never boxes', () => {
    expect(ruleOpensOnBlocks(timelapseOpensOn([1]), true)).toEqual({
      debug: { reason: 'debugNothing' },
    })
    expect(ruleOpensOnBlocks(timelapseOpensOn([1, 2]), true).live).toEqual({
      reason: 'liveMany',
      count: 2,
    })
  })

  it('a summary has none of the three', () => {
    expect(destinationOpensOnBlocks(SUMMARY_OPENS_ON, {}, undefined)).toEqual({
      live: { reason: 'liveNone' },
      clip: { reason: 'clipNever' },
      debug: { reason: 'debugNothing' },
    })
  })
})
