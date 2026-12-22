/** The "Replaces these rules" link: round trip, and clearing it on save. */
import type { NcRule } from '@dominevo/types'
import { NC_CONDITION_CATALOG } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import {
  buildRuleClears,
  buildRuleInput,
  emptyRuleForm,
  ruleToForm,
} from '../notification-rules.helpers'

const STORED: NcRule = {
  id: 'r1',
  name: 'Doorbell',
  enabled: true,
  disabledTargetIds: [],
  delivery: 'immediate',
  conditions: { classes: ['person'] },
  targets: [{ targetId: 't1' }],
  media: { attach: 'best' },
  throttle: { cooldownSec: 60, scope: 'rule-device' },
  priority: 3,
  createdBy: 'admin',
  createdAt: 1,
  updatedAt: 2,
  replaces: { ruleIds: ['r2'], waitSec: 15 },
}

describe('replaces in the admin form', () => {
  it('round-trips the link, leaving an unset time unset', () => {
    const form = ruleToForm(STORED)
    expect(form.replacesRuleIds).toEqual(['r2'])
    expect(form.replacesWaitSec).toBe(15)
    expect(form.replacesSilenceSec).toBeUndefined()
    const input = buildRuleInput(form, undefined, NC_CONDITION_CATALOG)
    expect(input.replaces).toEqual({ ruleIds: ['r2'], waitSec: 15 })
  })

  it('sends nothing and clears a stored link when no rule is picked', () => {
    const form = { ...ruleToForm(STORED), replacesRuleIds: [] }
    const input = buildRuleInput(form, undefined, NC_CONDITION_CATALOG)
    expect(input.replaces).toBeUndefined()
    expect(buildRuleClears(form, NC_CONDITION_CATALOG)).toContain('replaces')
  })

  it('a new rule has no link', () => {
    expect(emptyRuleForm('immediate').replacesRuleIds).toEqual([])
  })
})
