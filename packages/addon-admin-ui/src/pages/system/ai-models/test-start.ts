/**
 * How another tab sends a model to its tests: the model in the URL, and the tests to start in the
 * history entry's state, so a reload or a copied link opens the tab without running anything.
 */
import { AI_PROFILE_ABILITIES } from '@dominevo/types'
import type { AiModelRef } from '@dominevo/types'
import { z } from 'zod'
import type { ModelAbility } from './model-facts'

export const TEST_MODEL_PARAM = 'model'

const TestStartSchema = z.object({ startTests: z.array(z.enum(AI_PROFILE_ABILITIES)) })
export interface TestStart {
  readonly startTests: readonly ModelAbility[]
}

export function testUrl(ref: AiModelRef): string {
  return `/system/ai?${new URLSearchParams({ tab: 'test', [TEST_MODEL_PARAM]: ref }).toString()}`
}

/** The tests to start; `[]` = none asked for. */
export function startOf(state: unknown): readonly ModelAbility[] {
  const parsed = TestStartSchema.safeParse(state)
  return parsed.success ? parsed.data.startTests : []
}
