import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'

/** The token format version; a future change of the signed fields bumps it. */
const TOKEN_VERSION = 'v1'
const KEY_BYTES = 32

/** A fresh 256-bit HMAC key, base64url. The caller stores it as a hub secret. */
const CANONICAL_BASE36 = /^(0|[1-9a-z][0-9a-z]*)$/
const CANONICAL_DECIMAL = /^(0|[1-9][0-9]*)$/

export function newPushActionKey(): string {
  return randomBytes(KEY_BYTES).toString('base64url')
}

/** What a token binds: one delivery, the person it was addressed to, the phone that got it. */
export interface PushActionClaims {
  /** The notification id the phone holds (`n` on the wire). */
  readonly n: string
  readonly userId: string
  /** The phone's own device id, only so a refused action can be logged against it. */
  readonly deviceId: number
  /** UTC epoch seconds after which the token is refused. */
  readonly expiresAtSec: number
}

function macOf(key: string, claims: PushActionClaims): Buffer {
  // Length-prefixed fields: no value can shift into its neighbour.
  const text = [claims.n, claims.userId, String(claims.deviceId), String(claims.expiresAtSec)]
    .map((part) => `${part.length}:${part}`)
    .join('|')
  return createHmac('sha256', key).update(`${TOKEN_VERSION}|${text}`).digest()
}

/**
 * `k`: ONE stateless capability per notification, not per button. The person and the expiry
 * travel in it (the hub keeps nothing), and the MAC covers them with the notification id, so a
 * token cannot be moved to another notification, person or phone.
 */
export function signPushActionToken(key: string, claims: PushActionClaims): string {
  return [
    TOKEN_VERSION,
    claims.expiresAtSec.toString(36),
    String(claims.deviceId),
    Buffer.from(claims.userId, 'utf8').toString('base64url'),
    macOf(key, claims).subarray(0, 18).toString('base64url'),
  ].join('.')
}

export type PushActionTokenCheck =
  | { readonly ok: true; readonly claims: PushActionClaims }
  | { readonly ok: false; readonly reason: 'malformed' | 'bad-signature' | 'expired' }

/** Checks a token against the notification id `n` it is presented with. Never throws. */
export function verifyPushActionToken(
  key: string,
  n: string,
  token: string,
  nowSec: number,
): PushActionTokenCheck {
  const parts = token.split('.')
  if (parts.length !== 5 || parts[0] !== TOKEN_VERSION) return { ok: false, reason: 'malformed' }
  const [, expiryText, deviceText, userText, macText] = parts
  if (
    expiryText === undefined ||
    deviceText === undefined ||
    userText === undefined ||
    macText === undefined
  ) {
    return { ok: false, reason: 'malformed' }
  }
  // Canonical spellings only: the MAC covers the numbers, not the text, so "09" or "00x" would
  // otherwise verify as the same claims under a second spelling of the same token.
  if (!CANONICAL_BASE36.test(expiryText) || !CANONICAL_DECIMAL.test(deviceText)) {
    return { ok: false, reason: 'malformed' }
  }
  const expiresAtSec = Number.parseInt(expiryText, 36)
  const deviceId = Number(deviceText)
  const userId = Buffer.from(userText, 'base64url').toString('utf8')
  if (
    !Number.isSafeInteger(expiresAtSec) ||
    !Number.isSafeInteger(deviceId) ||
    deviceId < 0 ||
    userId.length === 0
  ) {
    return { ok: false, reason: 'malformed' }
  }
  const claims: PushActionClaims = { n, userId, deviceId, expiresAtSec }
  const expected = macOf(key, claims).subarray(0, 18)
  const presented = Buffer.from(macText, 'base64url')
  if (presented.length !== expected.length || !timingSafeEqual(presented, expected)) {
    return { ok: false, reason: 'bad-signature' }
  }
  if (expiresAtSec <= nowSec) return { ok: false, reason: 'expired' }
  return { ok: true, claims }
}
