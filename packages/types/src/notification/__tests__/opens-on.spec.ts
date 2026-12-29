import { describe, expect, it } from 'vitest'
import { NotificationSchema } from '../../capabilities/notification-output.cap.js'
import {
  NcRuleClearableKeySchema,
  NcRuleInputSchema,
  NcRulePatchSchema,
  NcRuleSchema,
  NcTargetOverrideSchema,
  StoredNcTargetOverridesSchema,
} from '../../capabilities/notification-rules.cap.js'
import { sanitizeTargetOverride } from '../notification-fields.js'
import { NOTIFICATION_OPENS_ON, opensOnFor } from '../opens-on.js'
import {
  TimelapseRuleInputSchema,
  TimelapseRulePatchSchema,
  TimelapseRuleSchema,
} from '../timelapse-rule.js'

const RULE = { name: 'r', delivery: 'immediate', targets: [{ targetId: 'a' }] }
const STAMPS = { id: 'r1', createdBy: 'u', createdAt: 1, updatedAt: 1 }
const TIMELAPSE = {
  name: 't',
  deviceIds: [1],
  schedule: { windows: [{ days: [1], startMinute: 0, endMinute: 60 }] },
  targets: [{ targetId: 'a' }],
}

describe('what an opened notification shows first', () => {
  it('is the choice of the destination, else the one of the rule', () => {
    expect(opensOnFor('live', undefined)).toBe('live')
    expect(opensOnFor('live', {})).toBe('live')
    expect(opensOnFor('live', { opensOn: 'clip' })).toBe('clip')
    expect(opensOnFor(undefined, { opensOn: 'clip' })).toBe('clip')
    expect(opensOnFor(undefined, undefined)).toBeUndefined()
  })

  it('lets one destination open as it does without a choice, although the rule says live', () => {
    expect(NcTargetOverrideSchema.parse({ opensOn: null })).toEqual({ opensOn: null })
    expect(opensOnFor('live', { opensOn: null })).toBeUndefined()
  })

  it.each([
    ['an event rule', NcRuleInputSchema, NcRulePatchSchema, RULE],
    ['a timelapse rule', TimelapseRuleInputSchema, TimelapseRulePatchSchema, TIMELAPSE],
  ])('is kept on %s and refused when it is not one of the three', (_name, input, patch, rule) => {
    for (const opensOn of NOTIFICATION_OPENS_ON) {
      expect(input.parse({ ...rule, opensOn })).toMatchObject({ opensOn })
      expect(patch.parse({ opensOn })).toEqual({ opensOn })
      const own = { targetOverrides: { a: { opensOn } } }
      expect(input.parse({ ...rule, ...own })).toMatchObject(own)
    }
    expect(input.parse(rule)).not.toHaveProperty('opensOn')
    expect(patch.parse({ name: 'x' })).toEqual({ name: 'x' })
    // "first" is the absence of a choice, never a value.
    for (const wrong of ['first', 'later', null]) {
      expect(input.safeParse({ ...rule, opensOn: wrong }).success).toBe(false)
      expect(patch.safeParse({ opensOn: wrong }).success).toBe(false)
    }
    expect(patch.safeParse({ targetOverrides: { a: { opensOn: 'first' } } }).success).toBe(false)
  })

  it('reads a stored value it does not know as no choice, and keeps the rest of the rule', () => {
    const stored = { opensOn: 'later', targetOverrides: { a: { opensOn: 'later', priority: 4 } } }
    for (const read of [
      NcRuleSchema.parse({ ...RULE, ...STAMPS, ...stored }),
      TimelapseRuleSchema.parse({ ...TIMELAPSE, ...STAMPS, ...stored }),
    ]) {
      expect(read.opensOn).toBeUndefined()
      expect(read.targetOverrides?.['a']?.opensOn).toBeUndefined()
      expect(read.targetOverrides?.['a']?.priority).toBe(4)
    }
    expect(StoredNcTargetOverridesSchema.parse({ a: { opensOn: null } })).toEqual({
      a: { opensOn: null },
    })
  })

  it('can be taken off a rule', () => {
    expect(NcRuleClearableKeySchema.parse('opensOn')).toBe('opensOn')
  })

  it('travels on a notification, and never refuses one', () => {
    expect(NotificationSchema.parse({ body: 'b', opensOn: 'clip' }).opensOn).toBe('clip')
    expect(NotificationSchema.parse({ body: 'b', opensOn: 'later' }).opensOn).toBeUndefined()
  })

  it('survives the pruning an editor saves with', () => {
    expect(sanitizeTargetOverride({ opensOn: 'live' }, undefined)).toEqual({ opensOn: 'live' })
    expect(sanitizeTargetOverride({ opensOn: null }, ['title', 'attachments'])).toEqual({
      opensOn: null,
    })
    expect(sanitizeTargetOverride({ opensOn: 'live' }, ['title'])).toBeUndefined()
  })
})
