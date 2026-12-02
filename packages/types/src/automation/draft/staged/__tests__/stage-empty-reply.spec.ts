import { describe, expect, it } from 'vitest'
import { LlmGenerateResultSchema } from '../../../../capabilities/llm-shared.js'
import { stageGenerateOver } from '../ai-actions-provider.js'
import {
  EMPTY_REPLY_ISSUE,
  runStagedDraft,
  type StageGenerate,
  type StagedPlan,
  TRUNCATED_REPLY_ISSUE,
} from '../stage-runner.js'

interface PickState {
  readonly picked?: string
}

const PLAN: StagedPlan<PickState> = {
  initial: {},
  stages: [
    {
      id: 'pick',
      prompt: () => ({ system: 's', user: 'u', schema: { type: 'object' }, offered: 'a b' }),
      accept: (answer) =>
        typeof answer === 'object' && answer !== null && 'pick' in answer
          ? { ok: true, state: { picked: String(answer.pick) } }
          : { ok: false, issues: ['"pick" is required'] },
    },
  ],
  assemble: (state) => ({ picked: state.picked }),
  validate: (draft) => ({ ok: true, draft }),
  blame: () => undefined,
}

function model(text: string, truncated: boolean): StageGenerate {
  return stageGenerateOver(
    async () =>
      LlmGenerateResultSchema.parse({
        ok: true,
        text,
        model: 'm',
        usage: { inputTokens: 1, outputTokens: 1 },
        truncated,
        latencyMs: 1,
      }),
    'rule-draft',
    undefined,
  )
}

describe('an empty model reply', () => {
  it('is named as truncated when the backend hit the token limit, not as a schema failure', async () => {
    const result = await runStagedDraft(PLAN, model('', true))
    expect(result.valid).toBe(false)
    expect(result.steps.map((s) => s.issues)).toEqual([
      [TRUNCATED_REPLY_ISSUE],
      [TRUNCATED_REPLY_ISSUE],
      [TRUNCATED_REPLY_ISSUE],
    ])
  })

  it('is named as empty when nothing says why', async () => {
    const result = await runStagedDraft(PLAN, model('  ', false))
    expect(result.steps[0]?.issues).toEqual([EMPTY_REPLY_ISSUE])
  })

  it('keeps a wrong answer a schema failure', async () => {
    const result = await runStagedDraft(PLAN, model('{"other":1}', false))
    expect(result.steps[0]?.issues).toEqual(['"pick" is required'])
  })
})
