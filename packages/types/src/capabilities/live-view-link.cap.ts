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
 * It is also the hub's one door for the DEVICE credential of a phone's native extensions
 * (planning#1285): `mintDeviceToken` / `revokeDeviceTokens`, callable only by the personal
 * devices addon (the transport's `callerAddonId` stamp), each a token of the one format (D895)
 * bound to a personal device.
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

/** The addon that may mint and revoke device credentials: the owner of the personal devices. */
export const DEVICE_CREDENTIAL_ADDON_ID = 'provider-personal-devices'

/** Which of the owner's devices the credential serves: a phone's extensions or a paired watch. */
export const DeviceTokenSurfaceSchema = z.enum(['phone', 'watch'])
export type DeviceTokenSurface = z.infer<typeof DeviceTokenSurfaceSchema>

export const DeviceTokenMintInputSchema = z.object({
  /** The personal device the credential is bound to. */
  deviceId: z.number().int().nonnegative(),
  /** The device's owner: the credential acts for this user. */
  ownerUserId: z.string().min(1),
  /** Absent = `phone`. A `watch` credential carries the watch's own grants. */
  surface: DeviceTokenSurfaceSchema.optional(),
  /**
   * Mint even when the live credential still has more than half its life: a reinstall, or a
   * registration that cannot say the phone still holds it.
   */
  force: z.boolean().optional(),
})
export type DeviceTokenMintInput = z.infer<typeof DeviceTokenMintInputSchema>

export const DeviceTokenMintResultSchema = z.discriminatedUnion('status', [
  /** A fresh credential. The raw token is in this answer only. */
  z.object({
    status: z.literal('ok'),
    token: z.string(),
    /** Epoch ms. */
    expiresAt: z.number().int(),
  }),
  /** The live credential has more than half its life left: the phone keeps the one it holds. */
  z.object({ status: z.literal('fresh'), expiresAt: z.number().int() }),
  z.object({ status: z.literal('refused'), reason: LiveViewMintRefusalSchema }),
])
export type DeviceTokenMintResult = z.infer<typeof DeviceTokenMintResultSchema>

export const DeviceTokenRevokeInputSchema = z.object({
  deviceId: z.number().int().nonnegative(),
})
export type DeviceTokenRevokeInput = z.infer<typeof DeviceTokenRevokeInputSchema>

export const DeviceTokenRevokeResultSchema = z.object({
  revoked: z.number().int().nonnegative(),
})
export type DeviceTokenRevokeResult = z.infer<typeof DeviceTokenRevokeResultSchema>

export const LiveViewMintInputSchema = z.object({
  cameraDeviceId: z.number().int().nonnegative(),
  subjectUserId: z.string().min(1),
  /**
   * The caller wants talk-back on this view. The hub grants it only when the camera has
   * two-way audio AND the subject may talk on it; otherwise the token is minted without it
   * (the view still works), never refused.
   */
  talk: z.boolean(),
  /**
   * The pass opens ONLY the camera's linked devices (`cameraControls.list` / `run`): a
   * `controls-view` grant, no stream, no talk-back (`talk` is ignored). Absent = a live view.
   */
  controlsOnly: z.boolean().optional(),
})
export type LiveViewMintInput = z.infer<typeof LiveViewMintInputSchema>

export const LiveViewMintResultSchema = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('ok'),
    shareToken: z.string(),
    /** Epoch ms. */
    expiresAt: z.number().int(),
    /** The token carries talk-back: the camera has an intercom AND the user may talk. A client draws a mic only when true. */
    talk: z.boolean(),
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
    /**
     * Mint (or keep, while it has over half its life) the device credential of one personal
     * device, for its owner. Only `provider-personal-devices` may: the transport stamps
     * `callerAddonId` and any other caller is refused.
     */
    mintDeviceToken: method(DeviceTokenMintInputSchema, DeviceTokenMintResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
    /** Revoke every credential bound to a personal device (removal, unregister). Same caller gate. */
    revokeDeviceTokens: method(DeviceTokenRevokeInputSchema, DeviceTokenRevokeResultSchema, {
      kind: 'mutation',
      auth: 'admin',
    }),
  },
  vocabulary: { notOperatorFacing: NOT_A_DEVICE.IDENTITY },
} as const satisfies CapabilityDefinition

export type ILiveViewLinkProvider = InferProvider<typeof liveViewLinkCapability>
