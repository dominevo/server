/** The rules of the apps (planning#1504): what is shown, what the form may draw, what a save sends. */
import type { AppRule, AppRuleSource, ConfigUISchema } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  changedConfig,
  creatableKinds,
  drawableForm,
  mergeSourceRules,
  parseDigestsLeftHere,
  partialLabels,
  rebasedConfig,
  refusalOf,
  viewOfAppRule,
} from '../source-rules.helpers'

const FORM: ConfigUISchema = {
  sections: [
    {
      id: 'main',
      title: 'Main',
      fields: [
        { type: 'text', key: 'greeting', label: 'Greeting' },
        {
          type: 'group',
          key: 'to',
          label: 'To',
          fields: [{ type: 'notification-target-multiselect', key: 'targetIds', label: 'Send to' }],
        },
      ],
    },
  ],
}

const SOURCE: AppRuleSource = {
  addonId: 'calendars',
  status: 'ok',
  kinds: [
    {
      kindId: 'digest',
      label: 'Calendar digest',
      icon: 'calendar',
      level: 'personal',
      cardinality: 'many',
      form: FORM,
      defaults: {},
      canTest: false,
      canCreate: true,
    },
    {
      kindId: 'reminders',
      label: 'Reminders',
      icon: 'bell',
      level: 'personal',
      cardinality: 'one-per-person',
      form: FORM,
      defaults: {},
      canTest: false,
      canCreate: false,
    },
  ],
}

function appRule(over: Partial<AppRule> = {}): AppRule {
  return {
    id: 'r1',
    addonId: 'calendars',
    kindId: 'digest',
    name: 'Morning',
    enabled: true,
    ownerUserId: 'u1',
    config: {},
    rev: 1,
    targets: { kind: 'ids', ids: ['t1'] },
    createdAt: 1,
    updatedAt: 1,
    ...over,
  }
}

function targetField(form: ConfigUISchema) {
  const group = form.sections[0]?.fields[1]
  return group?.type === 'group' ? group.fields[0] : undefined
}

const DIGEST = {
  id: 'd1',
  name: 'Old',
  enabled: true,
  schedule: {
    timezone: 'Europe/Rome',
    windows: [{ days: [1], startMinute: 419, endMinute: 420 }],
  },
  targets: [{ targetId: 't1' }],
  tags: ['Home'],
}

describe('the rows', () => {
  it('names the kind in words, and by its id when the app no longer lists it', () => {
    expect(viewOfAppRule(appRule(), [SOURCE]).kindLabel).toBe('Calendar digest')
    expect(viewOfAppRule(appRule({ kindId: 'gone' }), [SOURCE]).kindLabel).toBe('gone')
  })

  it('a rule that exists on its own, and a read-only one, cannot be deleted', () => {
    expect(viewOfAppRule(appRule(), [SOURCE]).deletable).toBe(true)
    expect(viewOfAppRule(appRule({ kindId: 'reminders' }), [SOURCE]).deletable).toBe(false)
    expect(viewOfAppRule(appRule({ readOnly: true }), [SOURCE]).deletable).toBe(false)
    // One of many can be deleted also when only somebody else could make it.
    const kinds = SOURCE.kinds.map((kind) => ({ ...kind, canCreate: false }))
    expect(viewOfAppRule(appRule(), [{ ...SOURCE, kinds }]).deletable).toBe(true)
  })

  it('keeps the labels a rule holds in its settings, so the list can filter by them', () => {
    const labelled = appRule({ config: { tags: ['Energy'] } })
    expect(viewOfAppRule(labelled, [SOURCE]).tags).toEqual(['Energy'])
    expect(viewOfAppRule(appRule({ config: { tags: 'Energy' } }), [SOURCE]).tags).toBeUndefined()
    expect(viewOfAppRule(appRule({ config: {} }), [SOURCE]).tags).toBeUndefined()
  })

  it('an answer that is no list is null, never "no rules"', () => {
    expect(parseDigestsLeftHere({ kind: 'none' })).toBeNull()
    expect(parseDigestsLeftHere({ rules: [] })).toEqual([])
  })

  it('a digest left in the notification centre says when it runs and why it stays', () => {
    const [stays, moves] =
      parseDigestsLeftHere({
        rules: [
          { ...DIGEST, notMoved: 'too long' },
          { ...DIGEST, id: 'd2', notMoved: null },
        ],
      }) ?? []
    expect(stays?.summary).toBe('At 07:00 · not moved to the calendars: too long')
    expect(moves?.summary).toBe('At 07:00 · moves to the calendars by itself')
    expect(stays?.rule).toBeNull()
    expect(stays?.tags).toEqual(['Home'])
  })

  it('an older notification centre does not say why: the digest is still listed', () => {
    const [left] = parseDigestsLeftHere({ rules: [DIGEST] }) ?? []
    expect(left).toMatchObject({ id: 'd1', summary: 'At 07:00' })
  })

  it('an app that could be read only in part says how much, and which', () => {
    expect(
      partialLabels([
        { addonId: 'calendars', status: 'partial', skipped: 2, skippedIds: ['r1', 'r2'] },
        { addonId: 'other', status: 'partial', skipped: 1 },
        { addonId: 'fine', status: 'ok' },
        { addonId: 'silent', status: 'unavailable' },
      ]),
    ).toEqual(['calendars: 2 entries cannot be read: r1, r2', 'other: 1 entry cannot be read'])
  })

  it('a digest that is already in the calendars is one row', () => {
    const left = parseDigestsLeftHere({ rules: [{ ...DIGEST, notMoved: null }] }) ?? []
    const moved = viewOfAppRule(appRule({ id: 'd1' }), [SOURCE])
    expect(mergeSourceRules([moved], left)).toEqual([moved])
    expect(mergeSourceRules([], left)).toEqual(left)
  })
})

describe('the form', () => {
  const options = [{ id: 't1', label: 'Phone' }]

  const labelsOf = (rule: AppRule | null) => {
    const config = { targetIds: ['t1', 'old'] }
    const field = targetField(drawableForm({ form: FORM, config, targetOptions: options, rule }))
    return field?.type === 'multiselect' ? field.options.map((option) => option.label) : field
  }
  const sendsTo = { targets: { kind: 'ids' as const, ids: ['t1', 'old'] } }
  const T1 = { id: 't1', label: 'Phone', enabled: true }

  it('offers the targets of the owner, and keeps a chosen one that is gone', () => {
    const rule = appRule({ ...sendsTo, knownTargets: [T1] })
    expect(labelsOf(rule)).toEqual(['Phone', 'old (not available)'])
  })

  it('a chosen one the options leave out is named by the rule, and never called gone for that', () => {
    const named = [T1, { id: 'old', label: 'Hall', enabled: true }]
    expect(labelsOf(appRule({ ...sendsTo, knownTargets: named }))).toEqual(['Phone', 'Hall'])
    const unchecked = ['Phone', 'old (cannot be checked right now)']
    expect(labelsOf(appRule(sendsTo))).toEqual(unchecked)
    expect(labelsOf(null)).toEqual(unchecked)
    // Chosen since the rule was read: what it says is not about this one.
    const before = appRule({ targets: { kind: 'ids', ids: ['t1'] }, knownTargets: [T1] })
    expect(labelsOf(before)).toEqual(unchecked)
  })

  it('unreadable targets are said, never shown as an empty choice', () => {
    const form = drawableForm({
      form: FORM,
      config: { targetIds: ['t1'] },
      targetOptions: null,
      rule: null,
    })
    expect(targetField(form)).toMatchObject({ type: 'info', label: 'Send to', variant: 'warning' })
  })

  it('a field this page does not know is named, not dropped', () => {
    const section = JSON.parse(
      '{"id":"s","title":"S","fields":[{"type":"hologram","key":"h","label":"Hologram"}]}',
    )
    const form = drawableForm({
      form: { sections: [section] },
      config: {},
      targetOptions: options,
      rule: null,
    })
    expect(form.sections[0]?.fields[0]).toMatchObject({ type: 'info', label: 'Hologram' })
  })
})

describe('what a save sends', () => {
  it('only the changed keys, a cleared one as null', () => {
    expect(changedConfig({ a: 1, b: [1], c: 'x' }, { a: 1, b: [2], d: true })).toEqual({
      b: [2],
      c: null,
      d: true,
    })
  })

  it('puts the changes over a newer version without losing what changed there', () => {
    expect(rebasedConfig({ a: 5, b: 1, c: 'x' }, { b: 2, c: null })).toEqual({ a: 5, b: 2 })
  })

  it('every answer that is not a success has words', () => {
    expect(refusalOf({ status: 'done' })).toBeNull()
    expect(refusalOf({ status: 'refused', code: 'x', message: 'no' })).toBe('no')
    expect(refusalOf({ status: 'not-found' })).not.toBeNull()
    expect(refusalOf({ status: 'invalid', issues: [{ path: 'a', message: 'bad' }] })).toBe('bad')
  })

  it('offers for creation only the kinds that can be created', () => {
    expect(creatableKinds([SOURCE]).map((entry) => entry.key)).toEqual(['calendars/digest'])
  })
})
