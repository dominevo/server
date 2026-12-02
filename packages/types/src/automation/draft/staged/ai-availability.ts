/**
 * Whether an AI action can run (D315): derived from the LLM profiles, and an
 * UNANSWERED question is `unknown`, never `unavailable`. A failed or pending
 * read of the profile list must not look like "no profile configured".
 */
import type { AiActionAvailability } from '../../../capabilities/ai-actions.cap.js'

/** What one LLM profile says about itself, as the availability rule needs it. */
export interface AiProfileFact {
  readonly enabled: boolean
  readonly hasModel: boolean
  readonly supportsVision: boolean
}

/** The profile list as ASKED: `undefined` = not answered (pending or failed). */
export type AiProfileFacts = readonly AiProfileFact[] | undefined

export type AiLlmNeed = 'text' | 'vision'

export function aiActionAvailability(facts: AiProfileFacts, need: AiLlmNeed): AiActionAvailability {
  if (facts === undefined) return { state: 'unknown' }
  if (facts.length === 0) return { state: 'unavailable', reason: 'no-llm-profile' }
  const usable = facts.filter((p) => p.enabled && p.hasModel)
  if (usable.length === 0) return { state: 'unavailable', reason: 'no-usable-profile' }
  if (need === 'vision' && !usable.some((p) => p.supportsVision)) {
    return { state: 'unavailable', reason: 'no-vision-profile' }
  }
  return { state: 'available' }
}
