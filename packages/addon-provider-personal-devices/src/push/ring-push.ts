import { encryptWithPublicKey } from './envelope-encryptor.js'

/**
 * SPIKE (planning#972), not wired: a doorbell press delivered as a CALL push.
 *
 * A call push is a different APNs class from an alert, and the difference is all in the request,
 * not in the payload:
 *
 *  - `apns-push-type: voip`, and the topic is the app id with a `.voip` suffix;
 *  - it goes to the phone's CALL token, a second token the phone gets from its call-push
 *    registry — never to the alert token;
 *  - priority 10, and an expiry a few seconds after the ring ends: a ring delivered late is a
 *    phone ringing for nobody;
 *  - there is no `aps` dictionary: the app's process receives the payload itself.
 *
 * The phone MUST show an incoming call for every call push it receives (or the OS stops
 * delivering them), so this class is for a real ring only. A motion alert never takes this path.
 *
 * This module builds the request and nothing else. Who sends it — the relay, with a `pushType`
 * it does not have yet, or a sender the hub owns — is open (see the spike write-up).
 */

/** What a ring push asks the phone to do. */
export type RingOperation = 'ring' | 'cancel'

/** Why a ring is withdrawn; the phone shows "answered elsewhere" only for that one. */
export type RingCancelReason = 'answered-elsewhere' | 'timeout' | 'declined-everywhere'

export interface RingRequest {
  readonly operation: RingOperation
  /** The hub's id of the press: every phone ringing for it carries the same one. */
  readonly callId: string
  /** The camera the answered call opens on. */
  readonly deviceId: number
  readonly displayName?: string
  /** Which hub, for a phone that has several saved. */
  readonly hubId?: string
  /** Epoch milliseconds the ring stops being live. */
  readonly expiresAtMs: number
  readonly cancelReason?: RingCancelReason
}

/** The plaintext the phone opens, under `ring`. Short keys: it shares the alert push's budget. */
export interface RingWire {
  readonly v: 1
  readonly op: RingOperation
  readonly cid: string
  readonly dev: number
  readonly nam?: string
  readonly hub?: string
  readonly exp: number
  readonly rsn?: RingCancelReason
}

/** The APNs request headers of a call push, whoever sends it. */
export interface RingApnsHeaders {
  readonly 'apns-push-type': 'voip'
  readonly 'apns-topic': string
  readonly 'apns-priority': '10'
  /** Epoch SECONDS; APNs stops retrying after it. */
  readonly 'apns-expiration': string
}

export interface BuiltRingPush {
  /** No `aps`: only the sealed ring and its id. */
  readonly payload: { readonly e: string; readonly n: string }
  readonly headers: RingApnsHeaders
}

/** A late ring is worse than a lost one: APNs may retry only this long past the ring's end. */
export const RING_EXPIRY_GRACE_SECONDS = 5
export const RING_WIRE_VERSION = 1
const MAX_NAME_LENGTH = 80
/** The phone refuses any other id: it ends up in a route. */
const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/

export class RingRequestError extends Error {
  constructor(readonly field: 'callId' | 'deviceId' | 'hubId' | 'appId') {
    super(`ring push refused: ${field} is not usable`)
    this.name = 'RingRequestError'
  }
}

export function ringWireOf(request: RingRequest): RingWire {
  if (!SAFE_ID.test(request.callId)) throw new RingRequestError('callId')
  if (!Number.isInteger(request.deviceId) || request.deviceId <= 0) {
    throw new RingRequestError('deviceId')
  }
  if (request.hubId !== undefined && !SAFE_ID.test(request.hubId)) {
    throw new RingRequestError('hubId')
  }
  const name = request.displayName?.trim().slice(0, MAX_NAME_LENGTH)
  return {
    v: RING_WIRE_VERSION,
    op: request.operation,
    cid: request.callId,
    dev: request.deviceId,
    ...(name === undefined || name === '' ? {} : { nam: name }),
    ...(request.hubId === undefined ? {} : { hub: request.hubId }),
    exp: request.expiresAtMs,
    ...(request.operation === 'cancel' && request.cancelReason !== undefined
      ? { rsn: request.cancelReason }
      : {}),
  }
}

export function ringApnsHeaders(appId: string, expiresAtMs: number): RingApnsHeaders {
  if (!/^[A-Za-z0-9.-]{1,155}$/.test(appId)) throw new RingRequestError('appId')
  return {
    'apns-push-type': 'voip',
    'apns-topic': `${appId}.voip`,
    'apns-priority': '10',
    'apns-expiration': String(Math.ceil(expiresAtMs / 1000) + RING_EXPIRY_GRACE_SECONDS),
  }
}

/**
 * The call push for one phone: the ring sealed with that phone's public key, and the headers.
 * Throws `EnvelopeKeyError` for a key that cannot seal and {@link RingRequestError}.
 */
export async function buildRingPush(input: {
  readonly ring: RingRequest
  /** The phone's registered app id (`PushRegistrationBody.appId`). */
  readonly appId: string
  readonly publicKeyJwk: string
}): Promise<BuiltRingPush> {
  const wire = ringWireOf(input.ring)
  const headers = ringApnsHeaders(input.appId, input.ring.expiresAtMs)
  const e = await encryptWithPublicKey(JSON.stringify({ ring: wire }), input.publicKeyJwk)
  return { payload: { e, n: input.ring.callId }, headers }
}
