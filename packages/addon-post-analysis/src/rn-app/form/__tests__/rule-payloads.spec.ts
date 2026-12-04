import { describe, expect, it } from 'vitest'
import { NcRuleInputSchema, NcRulePatchSchema, NcViewerRuleSchema } from '../nc-wire.js'
import { creatableKinds } from '../rule-kind-nav.js'
import { ruleSaveRequest, seedFormForKind } from '../rule-draft-source.js'
import { emptyRuleForm } from '../rule-editor.js'

const OPTIONS = { ownTargetIds: ['t1'], catalog: [], isAdmin: false } as const

describe('save payloads per creatable kind', () => {
  for (const kind of creatableKinds(false)) {
    it(`${kind}: a named new rule creates an input the hub schema accepts`, () => {
      const form = { ...seedFormForKind(kind), name: `rule ${kind}`, targetIds: ['t1'] }
      const request = ruleSaveRequest(form, null, OPTIONS)
      expect(request.mode).toBe('create')
      if (request.mode !== 'create') return
      const parsed = NcRuleInputSchema.safeParse(request.input)
      expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
      expect(request.input.name).toBe(`rule ${kind}`)
    })
  }

  it('an edit sends a patch the hub patch schema accepts, with clear keys', () => {
    const rule = NcViewerRuleSchema.parse({
      id: 'r1',
      name: 'Front door',
      enabled: true,
      delivery: 'immediate',
      conditions: { classes: ['person'] },
      targets: [{ targetId: 't1' }],
      media: { attach: 'best' },
      priority: 3,
      createdBy: 'me',
      createdAt: 1,
      updatedAt: 2,
      disabledTargetIds: [],
      readOnly: false,
      template: { title: 'Hello' },
    })
    const form = {
      ...emptyRuleForm(),
      name: 'Front door',
      targetIds: ['t1'],
      delivery: 'immediate' as const,
    }
    const request = ruleSaveRequest(form, rule, OPTIONS)
    expect(request.mode).toBe('update')
    if (request.mode !== 'update') return
    expect(request.ruleId).toBe('r1')
    const parsed = NcRulePatchSchema.safeParse(request.patch)
    expect(parsed.success, JSON.stringify(parsed.error?.issues)).toBe(true)
    expect(Array.isArray(request.clear)).toBe(true)
  })
})
