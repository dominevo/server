import { z } from 'zod'

// A module of its own because `integration-instances` needs it and is loaded by every addon
// runner: importing it from `integrations.cap` brought that whole capability into each of them.

/**
 * Why a test could not be answered as a plain boolean.
 *
 * `success` alone collapsed four different situations into one red box, and the
 * one that mattered most — "nobody ever asked the remote anything" — looked
 * exactly like "the remote said no". The status is the discriminator:
 *
 *   - `validated`    — a provider-declared test ran and the remote ACCEPTED.
 *   - `rejected`     — a provider-declared test ran and the remote REFUSED.
 *                      The only status that blocks `integrationInstances.createInstance`.
 *   - `inconclusive` — a test IS declared but could not complete (timeout,
 *                      DNS, 5xx). Nothing was observed; not a failure.
 *   - `unsupported`  — this integration declares NO test. Nothing was
 *                      observed either; not a failure, and not a pass.
 *
 * `unsupported` and `inconclusive` both carry `success: false` so an older
 * client can never read them as a green tick, and both carry an `error` string
 * that SAYS the test did not run rather than inventing a failure.
 */
export const TestConnectionStatusEnum = z.enum([
  'validated',
  'rejected',
  'inconclusive',
  'unsupported',
])

export const TestConnectionResultSchema = z.object({
  /** True ONLY for `validated`. Never true for a test that did not run. */
  success: z.boolean(),
  error: z.string().optional(),
  /** Optional for wire back-compat with clients built before the tri-state;
   *  the server always sets it. */
  status: TestConnectionStatusEnum.optional(),
  /** Addon id whose declared test answered — `null` when none did. Lets the UI
   *  attribute a result instead of blaming "the integration". */
  testedBy: z.string().nullable().optional(),
  latencyMs: z.number().nonnegative().optional(),
  /** Human detail from a `validated` result ("3 devices on this account"). */
  detail: z.string().optional(),
})

export type IntegrationTestConnectionStatus = z.infer<typeof TestConnectionStatusEnum>
export type IntegrationTestConnectionResult = z.infer<typeof TestConnectionResultSchema>
