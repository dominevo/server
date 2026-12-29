/** The rows of a person's own accounts (planning#1699). */
import { AiOwnStateSchema } from '@dominevo/types'
import { z } from 'zod'

export const StoredOwnModelSchema = z.object({
  /** The service's own name of it. */
  model: z.string(),
  label: z.string(),
  images: z.boolean(),
})
export type StoredOwnModel = z.infer<typeof StoredOwnModelSchema>

/**
 * One account of one person. The row belongs to `userId` and to nobody else: it is read with it in
 * the query, never picked out of a longer list afterwards.
 */
export const StoredOwnAccountSchema = z.object({
  userId: z.string().min(1),
  service: z.string().min(1),
  /** In the keychain; the row holds only the marker. */
  apiKey: z.string().optional().meta({ secret: true }),
  /** One more with every new key: what an older key's answer says is not about this one. */
  keyVersion: z.number().int(),
  usesYourData: z.boolean(),
  models: z.array(StoredOwnModelSchema),
  /** The ticked ones, by the service's own name. */
  picked: z.array(z.string()),
  state: AiOwnStateSchema,
  since: z.number().int().nullable().default(null),
  until: z.number().int().nullable().default(null),
  lastAnswerAt: z.number().int().nullable().default(null),
  addedAt: z.number().int(),
})
export type StoredOwnAccount = z.infer<typeof StoredOwnAccountSchema>

/** The administrator's switch. No row = people may link accounts. */
export const StoredOwnSwitchSchema = z.object({ allowed: z.boolean() })
export type StoredOwnSwitch = z.infer<typeof StoredOwnSwitchSchema>
