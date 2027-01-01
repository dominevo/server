/** The two primitives of `AppBuildVerifier` on Node's own cryptography: what the hub and the specs use. */
import { createHash, createPublicKey, verify } from 'node:crypto'
import type { AppBuildVerifier } from './app-build-signature-state.js'
import { isAppPublicKey } from './app-key-handover.js'

const ED25519_SIGNATURE_BYTES = 64

/** The bytes of a base64 text, or `null` when it is not the one spelling of those bytes. */
function strictBase64(text: string, bytes: number): Buffer | null {
  if (typeof text !== 'string') return null
  const decoded = Buffer.from(text, 'base64')
  return decoded.length === bytes && decoded.toString('base64') === text ? decoded : null
}

export const nodeAppBuildVerifier: AppBuildVerifier = {
  fingerprintOf(publicKey) {
    if (!isAppPublicKey(publicKey)) return null
    return createHash('sha256').update(Buffer.from(publicKey, 'base64')).digest('hex')
  },
  verify(publicKey, text, signature) {
    if (!isAppPublicKey(publicKey) || typeof text !== 'string') return false
    const value = strictBase64(signature, ED25519_SIGNATURE_BYTES)
    if (value === null) return false
    try {
      const x = Buffer.from(publicKey, 'base64').toString('base64url')
      const key = createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x }, format: 'jwk' })
      return verify(null, Buffer.from(text, 'utf8'), key, value)
    } catch {
      // A key that is 32 bytes and no point of the curve: it verifies nothing.
      return false
    }
  },
}
