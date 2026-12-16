/**
 * `/addon/:addonId/*` authentication + authorization — the hub's addon
 * routes and data planes ask exactly the questions tRPC asks (D892): the ONE
 * verifier turns the bearer into a principal, the ONE matcher
 * (`authorize`, D1118) reads its scopes. There is no prefix check here.
 *
 * Every refusal is logged with its reason: it is a request an operator will
 * be asking about ("why did Home Assistant stop actuating?"), and a branch
 * that drops a request silently reads as "never happened" (D103).
 */
import type {
  CredentialRefusalReason,
  CredentialScope,
  IScopedLogger,
  TokenScope,
} from '@dominevo/types'
import { capabilityScopesOf } from '@dominevo/types'
import { type AuthTarget, authorize } from '@dominevo/server/system'
import type { CredentialVerifier, Principal, RequestFacts } from './credential-verifier.js'
import type { RateLimiter } from './auth-rate-limit.js'
import type { DeviceScopeLookup } from '@dominevo/server/system'
import { liveMediaAccessOf } from '../api/trpc/device-access.js'

/**
 * One device credential may make this many requests per window on the routes that serve it: a
 * widget or Control Center timeline refreshes in bursts, and a stuck loop must not become a
 * flood. Past it the hub answers 429 with `retry-after`, once logged per window.
 */
export const DEVICE_CREDENTIAL_RATE = { windowMs: 60_000, max: 120 } as const

/**
 * The live-media planes (`deviceGate: 'live-media'`) are polled, one request per picture: a
 * watch at 4 fps is 240 a minute, a phone with a few tiles more. One bucket per credential,
 * apart from the 120/min the device credential has on every other route.
 */
export const LIVE_MEDIA_RATE = { windowMs: 60_000, max: 420 } as const

/** What an addon's route or data plane declares: the `addon-route` target without its kind. */
export type AddonRouteTarget = Omit<Extract<AuthTarget, { kind: 'addon-route' }>, 'kind'>

export type AddonRouteAuthLogger = Pick<IScopedLogger, 'warn'>

export type AddonRouteAuthResult =
  | {
      readonly ok: true
      readonly principal: Principal
      readonly shareHeaders: Readonly<Record<string, string>> | null
    }
  | {
      readonly ok: false
      readonly status: 401 | 403 | 429
      readonly error: string
      /** Why a known minted token was refused, for a native extension to act on (401 only). */
      readonly reason?: CredentialRefusalReason
      /** Seconds until a rate-limited device credential may call again (429 only). */
      readonly retryAfterSeconds?: number
    }

export async function authorizeAddonBearer(input: {
  readonly bearer: string
  readonly verifier: CredentialVerifier
  readonly target: AddonRouteTarget
  readonly facts?: RequestFacts
  readonly logger: AddonRouteAuthLogger
  /** Limits a device credential per token id; absent means unlimited. */
  readonly deviceLimiter?: RateLimiter
}): Promise<AddonRouteAuthResult> {
  const principal = await input.verifier.verify(input.bearer, input.facts ?? {})
  if (principal === null) {
    const reason = await input.verifier.refusalOf(input.bearer)
    input.logger.warn('addon route: refused a bearer that authenticates nobody', {
      meta: {
        addonId: input.target.addonId,
        method: input.target.method,
        ...(reason !== null ? { reason } : {}),
      },
    })
    return {
      ok: false,
      status: 401,
      error: 'Invalid token',
      ...(reason !== null ? { reason } : {}),
    }
  }
  if (principal.deviceBinding !== undefined && input.deviceLimiter !== undefined) {
    const verdict = input.deviceLimiter.check(principal.credentialId)
    if (!verdict.allowed) {
      input.logger.warn('addon route: a device credential is over its rate limit', {
        tags: { deviceId: principal.deviceBinding },
        meta: {
          addonId: input.target.addonId,
          retryAfterSeconds: verdict.retryAfterSeconds,
        },
      })
      return {
        ok: false,
        status: 429,
        error: 'Too many requests',
        retryAfterSeconds: verdict.retryAfterSeconds,
      }
    }
  }
  const verdict = authorize(principal, {
    kind: 'addon-route',
    ...input.target,
  })
  if (!verdict.ok) {
    input.logger.warn('addon route: refused a principal outside its scopes', {
      ...(principal.deviceBinding !== undefined
        ? { tags: { deviceId: principal.deviceBinding } }
        : {}),
      meta: {
        addonId: input.target.addonId,
        method: input.target.method,
        reason: verdict.reason,
        credential: principal.auditTag,
        credentialId: principal.credentialId,
      },
    })
    // A device credential on a route that does not serve it is a stop signal for the extension:
    // 401 `scope`, the same family as `revoked`, so it shows its fallback and never retries.
    if (principal.deviceBinding !== undefined) {
      return { ok: false, status: 401, error: verdict.error, reason: 'scope' }
    }
    return { ok: false, status: verdict.status, error: verdict.error }
  }
  return { ok: true, principal, shareHeaders: verdict.shareHeaders }
}

/** The device a live-media request names: the first path segment after the plane's prefix. */
export function liveMediaDeviceIdOf(rest: string): number | null {
  const match = /^\/([1-9]\d{0,9})(?:\.jpg)?(?:\/|$)/.exec(rest)
  const digits = match?.[1]
  if (digits === undefined) return null
  const id = Number.parseInt(digits, 10)
  return Number.isSafeInteger(id) ? id : null
}

export type LiveMediaVerdict =
  | { readonly ok: true; readonly deviceId: number }
  | {
      readonly ok: false
      /** 404: not allowed OR no such camera, the same answer; 429: the credential's bucket. */
      readonly status: 404 | 429
      readonly retryAfterSeconds?: number
    }

/**
 * The per-request device gate of a `deviceGate: 'live-media'` plane, run after the plane's tier
 * check. One verdict for a refusal and for an unknown camera, so the plane is not an oracle for
 * which cameras exist. Every refusal is logged with the device.
 */
export function authorizeLiveMediaRequest(input: {
  readonly principal: Principal
  /** The path after the plane's prefix, no query. */
  readonly rest: string
  readonly lookup: DeviceScopeLookup
  readonly limiter: RateLimiter
  readonly logger: AddonRouteAuthLogger
  readonly addonId: string
}): LiveMediaVerdict {
  const { principal, lookup, logger } = input
  const bucket = input.limiter.check(`live-media:${principal.credentialId}`)
  if (!bucket.allowed) {
    logger.warn('live media: a credential is over its rate limit', {
      meta: {
        addonId: input.addonId,
        credential: principal.auditTag,
        credentialId: principal.credentialId,
        retryAfterSeconds: bucket.retryAfterSeconds,
      },
    })
    return { ok: false, status: 429, retryAfterSeconds: bucket.retryAfterSeconds }
  }
  const deviceId = liveMediaDeviceIdOf(input.rest)
  if (deviceId === null) {
    logger.warn('live media: a request names no camera', { meta: { addonId: input.addonId } })
    return { ok: false, status: 404 }
  }
  const known = lookup.getType(deviceId) !== null
  if (!known || !liveMediaAccessOf(principal, deviceId, lookup)) {
    logger.warn('live media: refused', {
      tags: { deviceId },
      meta: {
        addonId: input.addonId,
        why: known ? 'not-allowed' : 'unknown-camera',
        credential: principal.auditTag,
        credentialId: principal.credentialId,
      },
    })
    return { ok: false, status: 404 }
  }
  return { ok: true, deviceId }
}

/** Who the addon's handler is told is calling. */
export interface AddonRouteCaller {
  readonly user: {
    readonly id: string
    readonly username: string
    readonly isAdmin: boolean
  }
  /** The personal device a device credential is bound to; absent for any other caller. */
  readonly deviceBinding?: number
  /** A principal whose reach is its token's grants (not a person, not admin). */
  readonly scopedToken?: {
    readonly id: string
    readonly userId: string
    readonly scopes: TokenScope[]
  }
}

export function addonRouteCaller(principal: Principal): AddonRouteCaller {
  const scoped: readonly CredentialScope[] = principal.scopes
  return {
    user: {
      id: principal.subjectId,
      username: principal.username,
      isAdmin: principal.isAdmin,
    },
    ...(principal.deviceBinding !== undefined ? { deviceBinding: principal.deviceBinding } : {}),
    ...(principal.isAdmin || principal.userDelegated
      ? {}
      : {
          scopedToken: {
            id: principal.credentialId,
            userId: principal.subjectId,
            // Capability rows only: an addon reads grants, never a grants row (D1130).
            scopes: capabilityScopesOf(scoped).flatMap((s) => (s.type === 'grants' ? [] : [s])),
          },
        }),
  }
}
