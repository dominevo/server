/**
 * The opaque reference of ONE notification delivery (planning#1404).
 *
 * Everything that leaves the hub about a delivery — the push's notification id `n`, the paths
 * `live/<ref>`, `controls/<ref>`, `action/<ref>/<code>` and `push/delivery/<ref>` — names it by
 * this and by nothing else: no internal delivery id, no camera id, no event label ever appears in
 * a path the phone is handed. The hub resolves the camera and the owners from the ref.
 *
 * `dlv_` + 128 random bits in base64url: path-safe by construction (no escaping, no length
 * budget), and unguessable, so a ref is a lookup key that the per-user check still gates.
 *
 * Pure and browser-safe on purpose: the notification centre mints it and the personal-devices
 * builtin accepts it.
 */

export const DELIVERY_REF_PREFIX = 'dlv_'
const DELIVERY_REF_BYTES = 16
/** 16 bytes in base64url, unpadded. */
const DELIVERY_REF_BODY_LENGTH = 22
const DELIVERY_REF_PATTERN = /^dlv_[A-Za-z0-9_-]{22}$/

/** A fresh reference. */
export function mintDeliveryRef(): string {
  const bytes = new Uint8Array(DELIVERY_REF_BYTES)
  globalThis.crypto.getRandomValues(bytes)
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  const body = btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
  return `${DELIVERY_REF_PREFIX}${body.slice(0, DELIVERY_REF_BODY_LENGTH)}`
}

/** Whether a path segment has the shape of a delivery reference; anything else is refused. */
export function isDeliveryRef(value: string): boolean {
  return DELIVERY_REF_PATTERN.test(value)
}
