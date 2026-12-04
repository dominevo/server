import { NcRuleInputSchema, NcRuleUpdateInputSchema } from '@dominevo/types/client'
import { describe, expect, it } from 'vitest'
import {
  buildCreateInput,
  buildUpdateInput,
  draftFromRule,
  isDraftDirty,
  draftBlock,
  NcViewerRuleSchema,
  type NcViewerRule,
} from '../nc-model.js'
import {
  addWindow,
  clockToMinute,
  extrasFromRule,
  minuteToClock,
  removeWindow,
  setWindow,
  toggleDay,
  toggleSnoozeMinute,
  type RuleExtras,
} from '../nc-rule-extras.js'

function rule(over: Record<string, unknown> = {}): NcViewerRule {
  return NcViewerRuleSchema.parse({
    id: 'r1',
    name: 'R',
    enabled: true,
    delivery: 'immediate',
    conditions: {},
    targets: [{ targetId: 't1' }, { targetId: 'admin-t' }],
    media: {},
    throttle: { cooldownSec: 60, scope: 'rule-device', granularity: 'shared' },
    priority: 3,
    createdBy: 'u1',
    createdAt: 1,
    updatedAt: 1,
    readOnly: false,
    ...over,
  })
}
const OWN = ['t1']

function edited(r: NcViewerRule, over: Partial<RuleExtras>) {
  const draft = draftFromRule(r, OWN)
  return { ...draft, extras: { ...draft.extras, ...over } }
}

describe('rule extras: update payload', () => {
  it('an untouched draft names nothing of the extras and is clean', () => {
    const r = rule()
    const draft = draftFromRule(r, OWN)
    expect(isDraftDirty(draft, draft)).toBe(false)
    const out = buildUpdateInput(r, draft, OWN)
    expect(Object.keys(out.patch).sort()).toEqual(['conditions', 'enabled', 'name', 'targets'])
    expect(out.clear).toBeUndefined()
  })

  it('a changed cooldown replaces throttle whole, keeping the granularity the editor does not own', () => {
    const r = rule()
    const out = buildUpdateInput(r, edited(r, { cooldownSec: 300 }), OWN)
    expect(out.patch.throttle).toEqual({
      cooldownSec: 300,
      scope: 'rule-device',
      granularity: 'shared',
    })
    expect(NcRuleUpdateInputSchema.safeParse(out).success).toBe(true)
  })

  it('a changed picture keeps the media fields the editor does not own', () => {
    const r = rule({ media: { image: 'crop', zoneCrop: true } })
    const out = buildUpdateInput(r, edited(r, { image: 'clean', gif: true }), OWN)
    expect(out.patch.media).toMatchObject({
      image: 'clean',
      gif: true,
      zoneCrop: true,
    })
    expect(NcRuleUpdateInputSchema.safeParse(out).success).toBe(true)
  })

  it('emptying the templates, the schedule and the global flag goes through clear, never an empty value', () => {
    const r = rule({
      template: { title: 'T' },
      snoozeAllowGlobal: true,
      schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] },
    })
    const out = buildUpdateInput(
      r,
      edited(r, { title: ' ', snoozeAllowGlobal: false, schedule: undefined }),
      OWN,
    )
    expect([...(out.clear ?? [])].sort()).toEqual(['schedule', 'snoozeAllowGlobal', 'template'])
    expect(out.patch).not.toHaveProperty('template')
    expect(out.patch).not.toHaveProperty('schedule')
    expect(NcRuleUpdateInputSchema.safeParse(out).success).toBe(true)
  })

  it('snooze buttons: a chosen list is sent, and an untouched default is not', () => {
    const r = rule()
    expect(
      buildUpdateInput(r, edited(r, { snoozeOptions: [5, 30] }), OWN).patch.snoozeOptions,
    ).toEqual([5, 30])
    expect(buildUpdateInput(r, draftFromRule(r, OWN), OWN).patch).not.toHaveProperty(
      'snoozeOptions',
    )
  })

  it('a window with no day blocks the save', () => {
    const r = rule()
    const draft = edited(r, {
      schedule: { windows: [{ days: [], startMinute: 0, endMinute: 60 }] },
    })
    expect(draftBlock(draft, true)).toBe('window-days')
  })
})

describe('rule extras: create payload', () => {
  it('sends only what differs from the hub defaults, and the rule is a valid input', () => {
    const base = draftFromRule(rule(), OWN)
    const plain = buildCreateInput({ ...base, name: 'N' })
    expect(Object.keys(plain.rule).sort()).toEqual([
      'conditions',
      'delivery',
      'enabled',
      'name',
      'targets',
    ])
    const rich = buildCreateInput({
      ...base,
      name: 'N',
      extras: {
        ...extrasFromRule(rule()),
        priority: 5,
        cooldownSec: 0,
        image: 'crop',
        title: 'Hi {{deviceName}}',
        schedule: {
          windows: [{ days: [1], startMinute: 480, endMinute: 1080 }],
        },
      },
    })
    expect(rich.rule).toMatchObject({
      priority: 5,
      throttle: { cooldownSec: 0 },
      media: { image: 'crop' },
    })
    expect(NcRuleInputSchema.safeParse(rich.rule).success).toBe(true)
  })
})

describe('rule extras: helpers', () => {
  it('snooze buttons stay sorted and at most four', () => {
    expect(toggleSnoozeMinute([10, 30], 5)).toEqual([5, 10, 30])
    expect(toggleSnoozeMinute([5, 10, 30, 60], 120)).toEqual([5, 10, 30, 60])
    expect(toggleSnoozeMinute([5, 10], 10)).toEqual([5])
  })
  it('reads and writes clock times', () => {
    expect(minuteToClock(75)).toBe('01:15')
    expect(clockToMinute('8:05')).toBe(485)
    expect(clockToMinute('24:00')).toBeNull()
    expect(clockToMinute('nope')).toBeNull()
  })
  it('edits the windows; the last one removed leaves no schedule', () => {
    const s = addWindow(undefined)
    expect(s.windows).toHaveLength(1)
    const w = s.windows[0]
    if (w === undefined) throw new Error('window')
    expect(setWindow(s, 0, toggleDay(w, 1)).windows[0]?.days).toEqual([2, 3, 4, 5])
    expect(removeWindow(s, 0)).toBeUndefined()
  })
})

describe('rule extras: per-target overrides', () => {
  const stored = {
    t1: {
      priority: 5,
      schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] },
    },
    'admin-t': { actions: false },
  }

  it('reads the stored override of an own target', () => {
    const r = rule({ targetOverrides: stored })
    expect(draftFromRule(r, OWN).extras.overrides['t1']?.priority).toBe(5)
  })

  it('an untouched draft names no overrides and is clean', () => {
    const r = rule({ targetOverrides: stored })
    const draft = draftFromRule(r, OWN)
    expect(isDraftDirty(draft, draftFromRule(r, OWN))).toBe(false)
    expect(buildUpdateInput(r, draft, OWN).patch).not.toHaveProperty('targetOverrides')
  })

  it('replaces the whole map: the own entry takes the edit, fields it does not own and foreign entries stay', () => {
    const r = rule({ targetOverrides: stored })
    const draft = edited(r, {
      overrides: {
        t1: { priority: 2, title: ' Hi ', body: '', noActions: true },
      },
    })
    const input = buildUpdateInput(r, draft, OWN)
    expect(input.patch.targetOverrides).toEqual({
      t1: {
        schedule: stored.t1.schedule,
        priority: 2,
        template: { title: 'Hi' },
        actions: false,
      },
      'admin-t': { actions: false },
    })
    expect(NcRuleUpdateInputSchema.safeParse(input).success).toBe(true)
  })

  it('emptying the only own override sends the remaining map, and {} when nothing is left', () => {
    const r = rule({ targetOverrides: { t1: { priority: 4 } } })
    const draft = edited(r, {
      overrides: {
        t1: { priority: undefined, title: '', body: '', noActions: false },
      },
    })
    const input = buildUpdateInput(r, draft, OWN)
    expect(input.patch.targetOverrides).toEqual({})
    expect(NcRuleUpdateInputSchema.safeParse(input).success).toBe(true)
  })

  it('a new rule carries the overrides of the chosen notifiers only', () => {
    const draft = draftFromRule(rule(), OWN)
    const withOverrides = {
      ...draft,
      targetIds: ['t1'],
      extras: {
        ...draft.extras,
        overrides: {
          t1: { priority: 1, title: '', body: '', noActions: false },
          gone: { priority: 2, title: '', body: '', noActions: false },
        },
      },
    }
    const input = buildCreateInput(withOverrides)
    expect(input.rule.targetOverrides).toEqual({ t1: { priority: 1 } })
    expect(NcRuleInputSchema.safeParse(input.rule).success).toBe(true)
  })
})
