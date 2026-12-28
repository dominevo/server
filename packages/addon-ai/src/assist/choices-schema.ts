/**
 * The row of `assist-choices`. Its words are open: one this build does not know is kept, and not
 * answered.
 */
import { AiAbilityWordSchema, AiAssistChoiceSchema } from '@dominevo/types'
import { z } from 'zod'

export const StoredChoicesSchema = z.object({
  choices: z.record(AiAbilityWordSchema, AiAssistChoiceSchema).default({}),
  ownFirst: z.boolean().default(true),
})
export type StoredChoices = z.infer<typeof StoredChoicesSchema>
