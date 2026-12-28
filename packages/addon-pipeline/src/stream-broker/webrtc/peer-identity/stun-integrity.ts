import { createHmac, timingSafeEqual } from 'node:crypto'

export const STUN_HEADER_BYTES = 20
const USERNAME = 0x0006
const MESSAGE_INTEGRITY = 0x0008
const INTEGRITY_BYTES = 20

/**
 * Whether a STUN message carries the MESSAGE-INTEGRITY of the password that belongs to its USERNAME.
 * `passwordOf` answers `undefined` for a name that is not ours.
 */
export function hasIntegrity(
  data: Buffer,
  passwordOf: (username: string) => string | undefined,
): boolean {
  let password: string | undefined
  for (let at = STUN_HEADER_BYTES; at + 4 <= data.length; ) {
    const type = data.readUInt16BE(at)
    const length = data.readUInt16BE(at + 2)
    const value = data.subarray(at + 4, at + 4 + length)
    if (value.length !== length) return false
    if (type === USERNAME) password = passwordOf(value.toString('utf8'))
    if (type === MESSAGE_INTEGRITY) {
      if (password === undefined || length !== INTEGRITY_BYTES) return false
      // Signed as if the message ended with the signature.
      const signed = Buffer.from(data.subarray(0, at))
      signed.writeUInt16BE(at + 4 + INTEGRITY_BYTES - STUN_HEADER_BYTES, 2)
      return timingSafeEqual(createHmac('sha1', password).update(signed).digest(), value)
    }
    at += 4 + length + ((4 - (length % 4)) % 4)
  }
  return false
}
