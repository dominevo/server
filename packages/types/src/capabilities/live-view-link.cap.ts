import { z } from 'zod'
import { type CapabilityDefinition, type InferProvider, method } from './capability-definition.js'
import { NOT_A_DEVICE } from '../device/cap-vocabulary/system-reasons.js'

/**
 * `live-view-link` — internal hub-only cap that makes the short-lived,
 * watch-only token a notification's live view loads its page with
 * (planning#971, slice B).
 *
 * It exists because `auth.mintToken` needs a login session and the exchange
 * route holds none: the grant in the notification's link is the authority, and
 * this is the one place that turns it into a credential. The token is a
 * `share-view` / `grid-view` scope over ONE device with `talk` absent, issued
 * for the recipient (`subjectUserId`), so the verifier already cuts it to what
 * that user may see and ends it with the user.
 *
 * Provider: `$hub`, registered in `server/backend/src/main.ts`.
 */
export const LiveViewMintRefusalSchema = z.enum([
  /** The recipient no longer exists or is disabled. */
  'no-access',
  /** The hub could not write or sign the token. */
  'mint-failed',
])
export type LiveViewMintRefusal = z.infer<typeof LiveViewMintRefusalSchema>

export const LiveViewMintInputSchema = z.object({
  cameraDeviceId: z.number().int().nonnegative(),
  subjectUserId: z.string().min(1),
})
export type LiveViewMintInput = z.infer<typeof LiveViewMintInputSchema>

export const LiveViewMintResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    shareToken: z.string(),
    /** Epoch ms. */
    expiresAt: z.number().int(),
  }),
  z.object({ status: z.literal('refused'), reason: LiveViewMintRefusalSchema }),
])
export type LiveViewMintResult = z.infer<typeof LiveViewMintResultSchema>

export const liveViewLinkCapability = {
  name: 'live-view-link',
  scope: 'system',
  mode: 'singleton',
  internal: true,
  methods: {
    mint: method(LiveViewMintInputSchema, LiveViewMintResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition

export type ILiveViewLinkProvider = InferProvider<typeof liveViewLinkCapability>
