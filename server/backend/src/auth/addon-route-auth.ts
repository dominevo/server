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

import type { DeviceScopeLookup } from '@dominevo/server/system'
import { type AuthTarget, authorize } from '@dominevo/server/system'
import type {
  AddonDataPlaneEndpoint,
  CredentialRefusalReason,
  CredentialScope,
  DataPlaneDeviceGate,
  IScopedLogger,
  TokenScope,
} from '@dominevo/types'
import { capabilityScopesOf, isAnswerJudgedGate, liveMediaDeviceIdOfPath } from '@dominevo/types'
import { LIVE_MEDIA_PROBE, liveMediaAccessOf, TALK_PROBE } from '../api/trpc/device-access.js'
import type { RateLimiter } from './auth-rate-limit.js'
import type { CredentialVerifier, Principal, RequestFacts } from './credential-verifier.js'
import {
  authorizeRecordedPath,
  isRecordedMediaGate,
  RECORDED_PATH_REFUSAL,
  type RecordedPathVerdict,
} from './recorded-media-gate.js'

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

/**
 * The talk plane's bucket (`deviceGate: 'talk'`): a watch pushes 100 ms chunks, ten requests a
 * second with the session calls on top. Its own bucket per credential, apart from the live one.
 */
export const TALK_MEDIA_RATE = { windowMs: 60_000, max: 900 } as const

/**
 * A `public` data plane has no credential to count, so a client is judged by its FAILURES: a
 * request the plane answers 401/403/404/410 (no valid token, a dead one) is charged to the real
 * client address and plane; successes, 429s and 5xx are not. 60 a minute is one failed guess a
 * second, far beyond any honest player's retry of a dead playlist and far below the rate that
 * enumeration or a stale-token loop would burn. Counting every request instead throttled the
 * planes that legitimately burst (a webhook source, push actions, icons).
 */
export const PUBLIC_PLANE_FAILURE_RATE = { windowMs: 60_000, max: 60 } as const

/** The statuses of a public plane that mean "this client did not hold a valid credential". */
export const PUBLIC_PLANE_FAILURE_STATUSES: ReadonlySet<number> = new Set([401, 403, 404, 410])

/** What the guard needs of the raw response: its status at `finish`. */
export interface PublicPlaneResponse {
  readonly statusCode: number
  once(event: 'finish', listener: () => void): unknown
}

/**
 * The guard of a public data plane: refuses up front (429) a client whose failure bucket is
 * spent, and otherwise charges the bucket when the reply turns out to be a credential failure.
 */
export function guardPublicPlane(input: {
  readonly access: string
  readonly limiter: RateLimiter
  readonly plane: string
  readonly client: string | null
  readonly response: PublicPlaneResponse
}): { readonly retryAfterSeconds: number } | null {
  if (input.access !== 'public' || input.client === null) return null
  const key = `public-plane:${input.plane}:${input.client}`
  const verdict = input.limiter.peek(key)
  if (!verdict.allowed) return { retryAfterSeconds: verdict.retryAfterSeconds }
  input.response.once('finish', () => {
    if (PUBLIC_PLANE_FAILURE_STATUSES.has(input.response.statusCode)) input.limiter.check(key)
  })
  return null
}

/** What an addon's route or data plane declares: the `addon-route` target without its kind. */
export type AddonRouteTarget = Omit<Extract<AuthTarget, { kind: 'addon-route' }>, 'kind'>

/** What a data plane declares, as the matcher reads it. Every door of a plane asks with this. */
export function planeTarget(
  addonId: string,
  method: string,
  endpoint: AddonDataPlaneEndpoint & { readonly access: AddonRouteTarget['access'] },
): AddonRouteTarget {
  const { access, share, feature, deviceExtension, mediaReach, deviceGate } = endpoint
  return {
    addonId,
    method,
    access,
    share: share ?? [],
    ...(feature !== undefined ? { feature } : {}),
    ...(deviceExtension === true ? { deviceExtension: true } : {}),
    // The two planes of a live view in the media protocol: its connection, and its talk session.
    ...(mediaReach === true || deviceGate === 'talk' ? { liveView: true } : {}),
  }
}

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
  return liveMediaDeviceIdOfPath(rest)
}

export type LiveMediaVerdict =
  | { readonly ok: true; readonly deviceId: number }
  | Extract<RecordedPathVerdict, { readonly ok: false }>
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
  /** Which question is asked: a WebRTC live view (default) or a talk session. */
  readonly gate?: 'live-media' | 'talk'
}): LiveMediaVerdict {
  const { principal, lookup, logger } = input
  const gate = input.gate ?? 'live-media'
  const bucket = input.limiter.check(`${gate}:${principal.credentialId}`)
  if (!bucket.allowed) {
    logger.warn('live media: a credential is over its rate limit', {
      meta: {
        addonId: input.addonId,
        credential: principal.auditTag,
        credentialId: principal.credentialId,
        retryAfterSeconds: bucket.retryAfterSeconds,
      },
    })
    return {
      ok: false,
      status: 429,
      retryAfterSeconds: bucket.retryAfterSeconds,
    }
  }
  const deviceId = liveMediaDeviceIdOf(input.rest)
  if (deviceId === null) {
    logger.warn('live media: a request names no camera', {
      meta: { addonId: input.addonId },
    })
    return { ok: false, status: 404 }
  }
  const known = lookup.getType(deviceId) !== null
  if (
    !known ||
    !liveMediaAccessOf(principal, deviceId, lookup, gate === 'talk' ? TALK_PROBE : LIVE_MEDIA_PROBE)
  ) {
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

/**
 * The device gate of a data-plane endpoint, in the ONE place the HTTP path and the WebSocket
 * upgrade both ask it: `null` for a plane without a gate (nothing to decide), the verdict for a
 * `'live-media'` one. A gated plane that is refused here is never forwarded.
 *
 * An answer-judged gate has nothing to decide yet and answers `null` too: its judge travels with
 * the request (`answerGateFor`), and a WebSocket, which has no answer to judge, is refused by the
 * upgrade path.
 */
export function gateLiveMediaPlane(input: {
  readonly deviceGate: DataPlaneDeviceGate | undefined
  readonly principal: Principal
  readonly rest: string
  readonly lookup: DeviceScopeLookup
  readonly limiter: RateLimiter
  readonly logger: AddonRouteAuthLogger
  readonly addonId: string
}): LiveMediaVerdict | null {
  const gate = input.deviceGate
  if (gate === undefined || isAnswerJudgedGate(gate)) return null
  if (isRecordedMediaGate(gate)) return authorizeRecordedPath({ ...input, gate })
  return authorizeLiveMediaRequest({ ...input, gate })
}

/**
 * A gated plane has its own bucket, so the device-credential limiter (120/min, one request per
 * frame would exhaust it) is left off it; every other plane keeps that limiter, recorded media
 * included: a scrub is no poll, and has no bucket of its own.
 */
export function deviceLimiterFor(
  deviceGate: DataPlaneDeviceGate | undefined,
  limiter: RateLimiter,
): { readonly deviceLimiter?: RateLimiter } {
  return deviceGate === undefined || isRecordedMediaGate(deviceGate)
    ? { deviceLimiter: limiter }
    : {}
}

/** The bucket a gated plane is counted in: the talk plane's own, or the live one. */
export function mediaLimiterFor(
  deviceGate: DataPlaneDeviceGate | undefined,
  limiters: { readonly live: RateLimiter; readonly talk: RateLimiter },
): RateLimiter {
  return deviceGate === 'talk' ? limiters.talk : limiters.live
}

export interface LiveMediaRefusalReply {
  readonly status: 403 | 404 | 429
  readonly headers: Readonly<Record<string, string>>
  readonly body: { readonly error: string; readonly reason?: string }
}

/** The reply of a refused live-media request: never cached, the reason in a header. */
export function liveMediaRefusalReply(
  verdict: Extract<LiveMediaVerdict, { readonly ok: false }>,
): LiveMediaRefusalReply {
  if (verdict.status === 403) return RECORDED_PATH_REFUSAL
  const limited = verdict.status === 429
  return {
    status: verdict.status,
    headers: {
      'cache-control': 'no-store',
      'x-live-refusal': limited ? 'rate-limited' : 'not-found',
      ...(verdict.retryAfterSeconds !== undefined
        ? { 'retry-after': String(verdict.retryAfterSeconds) }
        : {}),
    },
    body: limited ? { error: 'Too many requests', reason: 'rate-limited' } : { error: 'Not found' },
  }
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
