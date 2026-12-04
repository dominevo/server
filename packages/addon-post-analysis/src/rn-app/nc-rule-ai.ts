/**
 * nc-rule-ai — the rule's AI sentence: whether a model writes the notification text and the person's own
 * question. The section is addon-owned (`nc.getRuleAi` / `nc.setRuleAi`), not a field of the rule, so it is
 * saved after the rule. The wire shape is read loosely (`passthrough`): the fields the editor does not own
 * (language, word cap, profile, timeouts) ride through untouched on every save.
 */
import { z } from 'zod'

export const NcRuleAiWireSchema = z
  .object({ enabled: z.boolean(), prompt: z.string().optional() })
  .passthrough()
export type NcRuleAiWire = z.infer<typeof NcRuleAiWireSchema>

export const NcRuleAiAnswerSchema = z.object({
  sections: z.array(z.object({ ruleId: z.string(), ai: NcRuleAiWireSchema })),
})

export const NC_AI_PROMPT_MAX = 2000

export interface AiDraft {
  readonly enabled: boolean
  readonly prompt: string
}

export const EMPTY_AI: AiDraft = { enabled: false, prompt: '' }

export function aiFromStored(stored: NcRuleAiWire | undefined): AiDraft {
  return stored === undefined ? EMPTY_AI : { enabled: stored.enabled, prompt: stored.prompt ?? '' }
}

export function isAiDirty(draft: AiDraft, saved: AiDraft): boolean {
  return draft.enabled !== saved.enabled || draft.prompt.trim() !== saved.prompt.trim()
}

export function aiBlock(draft: AiDraft): 'ai-prompt-length' | null {
  return draft.prompt.length > NC_AI_PROMPT_MAX ? 'ai-prompt-length' : null
}

export type AiSavePlan =
  | { readonly kind: 'none' }
  | { readonly kind: 'clear' }
  | { readonly kind: 'set'; readonly ai: NcRuleAiWire }

/** What to send for the draft: nothing when unchanged, `clear` for an emptied section, else the stored one with the edits. */
export function aiSavePlan(stored: NcRuleAiWire | undefined, draft: AiDraft): AiSavePlan {
  if (!isAiDirty(draft, aiFromStored(stored))) return { kind: 'none' }
  const prompt = draft.prompt.trim()
  if (!draft.enabled && prompt === '')
    return stored === undefined ? { kind: 'none' } : { kind: 'clear' }
  const { prompt: _old, ...rest } = stored ?? { enabled: false }
  return {
    kind: 'set',
    ai: {
      ...rest,
      enabled: draft.enabled,
      ...(prompt !== '' ? { prompt } : {}),
    },
  }
}
