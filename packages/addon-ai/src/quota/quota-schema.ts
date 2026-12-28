/** One row of `account-quotas`: what an account used and until when it rests. */
import { ObservedQuotaSchema } from '@dominevo/types'
import { z } from 'zod'
import { QuotaSliceSchema } from './windows.js'

export const StoredQuotaSchema = z.object({
  /** By `windowKey`: what was used, in slices of time. */
  used: z.record(z.string(), z.array(QuotaSliceSchema)).default({}),
  /** The last figures the provider sent. */
  observed: z.array(ObservedQuotaSchema).default([]),
  /** The provider said "too many requests". `until: null` = it did not say for how long. */
  rest: z
    .object({ since: z.number().int(), until: z.number().int().nullable() })
    .nullable()
    .default(null),
})
export type StoredQuota = z.infer<typeof StoredQuotaSchema>

export const NOTHING_USED: StoredQuota = { used: {}, observed: [], rest: null }
