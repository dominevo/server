/** The "Replaces these rules" link in the app editor: written when picked, cleared when emptied. */
import { describe, expect, it } from 'vitest'
import { emptyRuleForm, formToInput, type NcRuleFormState, ruleClearsFor } from '../rule-editor.js'

const OWN = { ownTargetIds: ['tgt-a'] }

function form(overrides: Partial<NcRuleFormState> = {}) {
  return { ...emptyRuleForm(), name: 'Doorbell', targetIds: ['tgt-a'], ...overrides }
}

describe('replaces in the app editor', () => {
  it('writes the link with the times the operator set', () => {
    const input = formToInput(form({ replacesRuleIds: ['r2'], replacesWaitSec: 15 }), OWN)
    expect(input.replaces).toEqual({ ruleIds: ['r2'], waitSec: 15 })
  })

  it('writes nothing for a rule that replaces none, and clears a stored link', () => {
    const f = form()
    expect(formToInput(f, OWN).replaces).toBeUndefined()
    expect(ruleClearsFor(f, { ...OWN, stored: { replaces: { ruleIds: ['r2'] } } })).toContain(
      'replaces',
    )
  })
})
