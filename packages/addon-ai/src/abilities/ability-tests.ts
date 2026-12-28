/**
 * The tests of what a model can do (planning#1665): a fixed question with a known answer, made of
 * fixtures alone. Nothing of the home is in it, no function is offered and none runs, and what the
 * model said is compared and dropped: a test is an outcome and a code.
 */
import type {
  AiAbilityTest,
  AiProfileAbility,
  LlmErrorCode,
  LlmImage,
  LlmProfile,
} from '@dominevo/types'
import type { SpentTokens } from '../assist/bounds.js'
import { PICTURE_OF_A_SEVEN } from './fixtures/picture-of-a-seven.js'

export interface AbilityQuestion {
  readonly system: string
  readonly prompt: string
  readonly images?: readonly LlmImage[]
  readonly maxTokens: number
}

interface Flow {
  readonly question: AbilityQuestion
  readonly passes: (answer: string) => boolean
}

/** Room for a model that thinks before it says one word. */
const MAX_TOKENS = 1024

const FLOWS: Readonly<Record<AiProfileAbility, Flow>> = {
  chat: {
    question: {
      system: 'You follow instructions exactly.',
      prompt: 'Reply with this one word and nothing else: lighthouse',
      maxTokens: MAX_TOKENS,
    },
    passes: (answer) => /\blighthouse\b/i.test(answer),
  },
  pictures: {
    question: {
      system: 'You describe pictures exactly.',
      prompt: 'Which digit is in this picture? Reply with the digit and nothing else.',
      images: [{ bytes: PICTURE_OF_A_SEVEN, mimeType: 'image/png' }],
      maxTokens: MAX_TOKENS,
    },
    // Every other digit in the answer is a guess among many.
    passes: (answer) => /\b(7|seven)\b/i.test(answer) && !/[0-689]/.test(answer),
  },
}

/** What asking came to. */
export type AbilityAnswer = { readonly tokens: SpentTokens } & (
  | { readonly ok: true; readonly text: string }
  | { readonly ok: false; readonly code: LlmErrorCode }
)

export type AskModel = (profile: LlmProfile, question: AbilityQuestion) => Promise<AbilityAnswer>

function reasonOf(code: LlmErrorCode): NonNullable<AiAbilityTest['reason']> {
  if (code === 'timeout') return 'timeout'
  if (code === 'refusal') return 'refused'
  if (code === 'unavailable') return 'unreachable'
  // The service knew the model and turned the question away as it stood.
  return code === 'bad-request' ? 'not-supported' : 'error'
}

/** `null` = the service took no more requests, which says nothing about the ability. */
export async function testAbility(
  profile: LlmProfile,
  ability: AiProfileAbility,
  ask: AskModel,
  now: () => number,
): Promise<AiAbilityTest | null> {
  const flow = FLOWS[ability]
  const at = now()
  const answer = await ask(profile, flow.question)
  const ran = { at, ms: Math.max(0, now() - at), model: profile.model }
  if (answer.ok) {
    return flow.passes(answer.text)
      ? { outcome: 'passed', ...ran }
      : { outcome: 'failed', ...ran, reason: 'wrong-answer' }
  }
  if (answer.code === 'rate-limited') return null
  return { outcome: 'failed', ...ran, reason: reasonOf(answer.code) }
}
