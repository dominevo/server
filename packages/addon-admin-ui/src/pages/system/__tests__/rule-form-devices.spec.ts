/**
 * `media.devices` (planning#1336) through the admin editor: absent = ON, and
 * an opt-out survives load -> form -> save (the save rebuilds `media` from the
 * form fields, so a field the form does not carry is silently reset to ON).
 */
import type { NcRule } from '@dominevo/types'
import { NC_CONDITION_CATALOG } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildRuleInput, ruleToForm } from '../notification-rules.helpers'

function rule(media: NcRule['media']): NcRule {
  return {
    id: 'r1',
    name: 'Front door',
    enabled: true,
    disabledTargetIds: [],
    delivery: 'immediate',
    conditions: { classes: ['person'] },
    targets: [{ targetId: 't1' }],
    media,
    throttle: { cooldownSec: 60, scope: 'rule-device' },
    priority: 3,
    createdBy: 'admin',
    createdAt: 1,
    updatedAt: 1,
  }
}

describe('rule media.devices — editor round trip', () => {
  it('an absent field reads as ON and saves without the key', () => {
    const form = ruleToForm(rule({ attach: 'best' }))
    expect(form.mediaDevices).toBe(true)
    const saved = buildRuleInput(form, undefined, NC_CONDITION_CATALOG)
    expect(saved.media?.devices).toBeUndefined()
  })

  it('devices:false survives load -> save', () => {
    const form = ruleToForm(rule({ attach: 'best', devices: false }))
    expect(form.mediaDevices).toBe(false)
    const saved = buildRuleInput(form, undefined, NC_CONDITION_CATALOG)
    expect(saved.media?.devices).toBe(false)
  })

  it('turning it back on drops the opt-out', () => {
    const form = ruleToForm(rule({ attach: 'best', devices: false }))
    const saved = buildRuleInput({ ...form, mediaDevices: true }, undefined, NC_CONDITION_CATALOG)
    expect(saved.media?.devices).toBeUndefined()
  })
})
