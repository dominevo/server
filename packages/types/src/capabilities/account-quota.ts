/**
 * What an account with an outside service may use, and when it is available again (planning#1665).
 *
 * An account is a provider and its key. Nothing here says what the service does: whatever counts
 * requests or units against an account can use it. The hub ships no figure of any provider: a limit
 * is declared by an administrator or read from the provider's own answers.
 */
import { z } from 'zod'

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value })
    return true
  } catch {
    return false
  }
}

/**
 * When a count starts again. `rolling`: each use leaves it one period later. `fixed`: at one hour of
 * the day in a named time zone, the first of the month for a month; daylight saving is followed.
 */
export const QuotaResetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('rolling') }),
  z.object({
    kind: z.literal('fixed'),
    hour: z.number().int().min(0).max(23),
    timeZone: z.string().min(1).max(64).refine(isTimeZone, 'not a time zone name'),
  }),
])
export type QuotaReset = z.infer<typeof QuotaResetSchema>

export const QuotaCountsSchema = z.enum(['requests', 'tokens'])
export type QuotaCounts = z.infer<typeof QuotaCountsSchema>

/** One limit of an account. */
export const QuotaWindowSchema = z.object({
  counts: QuotaCountsSchema,
  /** A minute is always rolling. */
  period: z.enum(['minute', 'day', 'month']),
  limit: z.number().int().positive().max(1_000_000_000_000),
  reset: QuotaResetSchema,
  /** Only the uses of this name count (a model id); absent = all of the account's. */
  scope: z.string().min(1).max(200).optional(),
})
export type QuotaWindow = z.infer<typeof QuotaWindowSchema>

/** What an administrator says about the account. */
export const AccountQuotaSchema = z.object({
  /**
   * Never go on to paid use: the account stops at its declared limits, and is not used at all while
   * none is declared.
   */
  freeOnly: z.boolean(),
  windows: z.array(QuotaWindowSchema).max(12),
})
export type AccountQuota = z.infer<typeof AccountQuotaSchema>

/** A figure read from the provider's own answers. */
export const ObservedQuotaSchema = z.object({
  /** What the provider calls it, without the parts every such name has (`requests`, `tokens-day`). */
  name: z.string(),
  counts: QuotaCountsSchema,
  limit: z.number().nonnegative().nullable(),
  remaining: z.number().nonnegative().nullable(),
  resetsAt: z.number().int().nullable(),
  /** When it was read. */
  at: z.number().int(),
})
export type ObservedQuota = z.infer<typeof ObservedQuotaSchema>

/** How the account stands now, for an administrator. */
export const AccountQuotaStateSchema = z.object({
  /** One per declared window, in their order. */
  windows: z.array(
    z.object({
      used: z.number().nonnegative(),
      /** When something of it is available again; `null` = nothing is used. */
      resetsAt: z.number().int().nullable(),
    }),
  ),
  observed: z.array(ObservedQuotaSchema),
  resting: z.boolean(),
  /** `null` = it does not rest, or nobody said until when. */
  restingUntil: z.number().int().nullable(),
})
export type AccountQuotaState = z.infer<typeof AccountQuotaStateSchema>
