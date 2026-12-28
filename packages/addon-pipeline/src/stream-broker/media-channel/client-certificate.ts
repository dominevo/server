import { createHash, createVerify, X509Certificate } from 'node:crypto'
import type { DtlsHandshake } from './werift-internals.js'

const SERVER_KEY_EXCHANGE = 12
const NAMED_CURVE = 3
const SHA_256 = 4
const SIGNATURES: ReadonlySet<number> = new Set([1, 3])

/** The key of this handshake as the client signed it, and the signature. */
function signedKeyOf(message: Buffer): { readonly key: Buffer; readonly signature: Buffer } | null {
  if (message.length < 4 || message[0] !== NAMED_CURVE) return null
  const end = 4 + (message[3] ?? 0)
  if (message.length < end + 4) return null
  if (message[end] !== SHA_256 || !SIGNATURES.has(message[end + 1] ?? 0)) return null
  const signature = message.subarray(end + 4)
  if (signature.length !== message.readUInt16BE(end + 2)) return null
  return { key: message.subarray(0, end), signature }
}

const fingerprintOf = (certificate: Buffer): string =>
  (createHash('sha256').update(certificate).digest('hex').toUpperCase().match(/../g) ?? []).join(
    ':',
  )

/**
 * Whether the other end of a finished handshake is who made the offer: it showed the certificate whose
 * fingerprint the offer has, and signed this handshake with its key. The offer came on the person's
 * own signed-in call, so this ties the channel to it.
 */
export function isClientOfOffer(handshake: DtlsHandshake, fingerprint: string): boolean {
  const { remoteCertificate, localRandom, remoteRandom } = handshake.cipher
  if (!Buffer.isBuffer(remoteCertificate)) return false
  if (fingerprintOf(remoteCertificate) !== fingerprint) return false
  const message = handshake.dtls.sortedHandshakeCache.find(
    (part) => part.msg_type === SERVER_KEY_EXCHANGE,
  )
  const signed = message === undefined ? null : signedKeyOf(message.fragment)
  if (signed === null) return false
  try {
    return createVerify('sha256')
      .update(localRandom.serialize())
      .update(remoteRandom.serialize())
      .update(signed.key)
      .verify(new X509Certificate(remoteCertificate).publicKey, signed.signature)
  } catch {
    return false
  }
}
