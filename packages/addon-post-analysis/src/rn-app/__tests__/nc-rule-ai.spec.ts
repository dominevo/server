import { describe, expect, it } from 'vitest'
import {
  aiBlock,
  aiFromStored,
  aiSavePlan,
  EMPTY_AI,
  NC_AI_PROMPT_MAX,
  NcRuleAiWireSchema,
} from '../nc-rule-ai.js'
import { NcRuleAiSchema } from '../../notification-center/rule-ai.js'

describe('rule AI section', () => {
  it('reads nothing as an empty draft', () => {
    expect(aiFromStored(undefined)).toEqual(EMPTY_AI)
  })

  it('sends nothing when unchanged or never set', () => {
    expect(aiSavePlan(undefined, EMPTY_AI)).toEqual({ kind: 'none' })
    const stored = NcRuleAiWireSchema.parse({ enabled: true, prompt: 'who?' })
    expect(aiSavePlan(stored, aiFromStored(stored))).toEqual({ kind: 'none' })
  })

  it('keeps the fields the editor does not own and validates against the server schema', () => {
    const stored = NcRuleAiWireSchema.parse({
      enabled: true,
      language: 'it',
      maxWords: 20,
      prompt: 'old',
    })
    const plan = aiSavePlan(stored, { enabled: true, prompt: ' new ' })
    if (plan.kind !== 'set') throw new Error('expected set')
    expect(plan.ai).toEqual({
      enabled: true,
      language: 'it',
      maxWords: 20,
      prompt: 'new',
    })
    expect(NcRuleAiSchema.safeParse(plan.ai).success).toBe(true)
  })

  it('an emptied section clears a stored one', () => {
    const stored = NcRuleAiWireSchema.parse({ enabled: true })
    expect(aiSavePlan(stored, EMPTY_AI)).toEqual({ kind: 'clear' })
  })

  it('refuses a question over the cap', () => {
    expect(aiBlock({ enabled: true, prompt: 'x'.repeat(NC_AI_PROMPT_MAX + 1) })).toBe(
      'ai-prompt-length',
    )
    expect(aiBlock(EMPTY_AI)).toBeNull()
  })
})
