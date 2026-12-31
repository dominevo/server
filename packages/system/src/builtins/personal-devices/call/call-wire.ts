import type { LiveProtocolDefault } from '@dominevo/types'
import { encryptWithPublicKey } from '../push/envelope-encryptor.js'
import type { RelayCallPayload } from '../push/relay-client.js'

/**
 * The ring a doorbell press puts on a phone, as a CALL push (D1160).
 *
 * A call push is another class than an alert: it goes to the phone's call token, has no `aps`
 * (the app's process receives it and must show a system call for EVERY one, or the OS stops
 * delivering them), and is worthless late. So this class carries a real ring or its cancel, and
 * nothing else; whether a phone is called at all is decided on the hub, before sending.
 *
 * One shape for the ring and for its cancel, sealed for the phone's push key like an alert.
 */

export type RingOperation = 'ring' | 'cancel'

/** Why a ring is withdrawn. */
export type RingCancelReason = 'answered-elsewhere' | 'timeout'

export interface RingRequest {
  readonly operation: RingOperation
  /** The hub's id of the ring: every phone ringing for it carries the same one, on every push. */
  readonly callId: string
  /** The camera an answered call opens. */
  readonly cameraId: number
  readonly displayName?: string
  /** The hub's id at the relay (`getPushRelayInfo().hubId`): which saved server is calling. */
  readonly hubId: string
  /** Epoch milliseconds the ring stops being live. A later push of the same call moves it. */
  readonly expiresAtMs: number
  readonly cancelReason?: RingCancelReason
}

/** The plaintext the phone opens, under `ring`. */
export interface RingWire {
  readonly v: 1
  readonly op: RingOperation
  readonly cid: string
  readonly dev: number
  readonly nam?: string
  readonly hub: string
  readonly exp: number
  readonly rsn?: RingCancelReason
  /**
   * On a `ring`: the hub's word on the live protocol, for a phone that chose none. Absent means
   * `webrtc` to the app.
   */
  readonly liveProtocolDefault?: LiveProtocolDefault
}

export interface BuiltRingPush {
  readonly payload: RelayCallPayload
  /** Epoch seconds the push service may retry until. */
  readonly expiration: number
}

/** A late ring is worse than a lost one: the push may be retried only this long past its end. */
export const RING_EXPIRY_GRACE_SECONDS = 5
export const RING_WIRE_VERSION = 1
const MAX_NAME_LENGTH = 80
/** The phone refuses any other id: it ends up in a route. */
const SAFE_ID = /^[A-Za-z0-9._:-]{1,128}$/

export class RingRequestError extends Error {
  constructor(readonly field: 'callId' | 'cameraId' | 'hubId') {
    super(`ring push refused: ${field} is not usable`)
    this.name = 'RingRequestError'
  }
}

export function ringWireOf(
  request: RingRequest,
  liveProtocolDefault?: LiveProtocolDefault,
): RingWire {
  if (!SAFE_ID.test(request.callId)) throw new RingRequestError('callId')
  if (!Number.isInteger(request.cameraId) || request.cameraId <= 0) {
    throw new RingRequestError('cameraId')
  }
  if (!SAFE_ID.test(request.hubId)) throw new RingRequestError('hubId')
  const name = request.displayName?.trim().slice(0, MAX_NAME_LENGTH)
  return {
    v: RING_WIRE_VERSION,
    op: request.operation,
    cid: request.callId,
    dev: request.cameraId,
    ...(name === undefined || name === '' ? {} : { nam: name }),
    hub: request.hubId,
    exp: request.expiresAtMs,
    ...(request.operation === 'cancel' && request.cancelReason !== undefined
      ? { rsn: request.cancelReason }
      : {}),
    ...(request.operation === 'ring' && liveProtocolDefault !== undefined
      ? { liveProtocolDefault }
      : {}),
  }
}

/** What one phone's call push is built from. */
export interface RingPushInput {
  readonly ring: RingRequest
  readonly publicKeyJwk: string
  /** Fingerprint of THAT key; the phone picks its private key (one per saved server) by it. */
  readonly keyFingerprint: string
  /** `undefined`: the word could not be read. */
  readonly liveProtocolDefault?: LiveProtocolDefault | undefined
}

/**
 * The call push for one phone: the ring sealed with that phone's public key, the call id and the
 * fingerprint of that key. Throws `EnvelopeKeyError` for a key that cannot seal, and
 * {@link RingRequestError}.
 */
export async function buildRingPush(input: RingPushInput): Promise<BuiltRingPush> {
  const wire = ringWireOf(input.ring, input.liveProtocolDefault)
  const e = await encryptWithPublicKey(JSON.stringify({ ring: wire }), input.publicKeyJwk)
  return {
    payload: { e, n: input.ring.callId, f: input.keyFingerprint },
    expiration: Math.ceil(input.ring.expiresAtMs / 1000) + RING_EXPIRY_GRACE_SECONDS,
  }
}
