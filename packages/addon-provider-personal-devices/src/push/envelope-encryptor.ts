/**
 * Seals a push plaintext for ONE device: a random AES-256-GCM key encrypts the
 * text and the device's RSA public key wraps that AES key (RSA-OAEP, SHA-256).
 * The result is `base64(JSON{ k, i, p, t })`, every field standard base64:
 * `k` the wrapped key, `i` the 12-byte nonce, `p` the ciphertext, `t` the
 * 16-byte tag. The phone's extension opens exactly this shape; the contract is
 * pinned by the vectors in the viewer's push-kit and by `envelope-encryptor.spec.ts`.
 *
 * The recipient key is the JWK text the phone generated on-device. The hub
 * never sees the private half and never falls back to plaintext: a bad key
 * throws.
 */

import { webcrypto } from 'node:crypto'

const AES_KEY_BITS = 256
const NONCE_BYTES = 12
const TAG_BYTES = 16
const MIN_MODULUS_BYTES = 256

export interface SealedEnvelope {
  /** RSA-OAEP-wrapped AES key. */
  readonly k: string
  /** AES-GCM nonce. */
  readonly i: string
  /** AES-GCM ciphertext, without the tag. */
  readonly p: string
  /** AES-GCM authentication tag. */
  readonly t: string
}

export class EnvelopeKeyError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'EnvelopeKeyError'
  }
}

const toBase64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')

async function importRecipientKey(publicKeyJwk: string): Promise<webcrypto.CryptoKey> {
  let parsed: webcrypto.JsonWebKey
  try {
    parsed = JSON.parse(publicKeyJwk)
  } catch {
    throw new EnvelopeKeyError('recipient public key is not valid JSON')
  }
  if (
    parsed.kty !== 'RSA' ||
    typeof parsed.n !== 'string' ||
    typeof parsed.e !== 'string' ||
    parsed.d !== undefined
  ) {
    throw new EnvelopeKeyError('recipient key must be an RSA public JWK')
  }
  if (Buffer.from(parsed.n, 'base64url').length < MIN_MODULUS_BYTES) {
    throw new EnvelopeKeyError('recipient key is shorter than 2048 bits')
  }
  try {
    return await webcrypto.subtle.importKey(
      'jwk',
      parsed,
      { name: 'RSA-OAEP', hash: 'SHA-256' },
      false,
      ['encrypt'],
    )
  } catch {
    throw new EnvelopeKeyError('recipient public key was rejected')
  }
}

/** The parts of the envelope, for callers that need to inspect them. */
export async function sealEnvelope(text: string, publicKeyJwk: string): Promise<SealedEnvelope> {
  const recipient = await importRecipientKey(publicKeyJwk)
  const aesKey = await webcrypto.subtle.generateKey(
    { name: 'AES-GCM', length: AES_KEY_BITS },
    true,
    ['encrypt'],
  )
  const nonce = webcrypto.getRandomValues(new Uint8Array(NONCE_BYTES))
  // WebCrypto returns ciphertext || tag.
  const sealed = new Uint8Array(
    await webcrypto.subtle.encrypt(
      { name: 'AES-GCM', iv: nonce },
      aesKey,
      new TextEncoder().encode(text),
    ),
  )
  const ciphertext = sealed.slice(0, sealed.length - TAG_BYTES)
  const tag = sealed.slice(sealed.length - TAG_BYTES)
  const wrapped = new Uint8Array(
    await webcrypto.subtle.encrypt(
      { name: 'RSA-OAEP' },
      recipient,
      await webcrypto.subtle.exportKey('raw', aesKey),
    ),
  )
  return { k: toBase64(wrapped), i: toBase64(nonce), p: toBase64(ciphertext), t: toBase64(tag) }
}

/** `base64(JSON{ k, i, p, t })`, the value of the push payload's `e` field. */
export async function encryptWithPublicKey(text: string, publicKeyJwk: string): Promise<string> {
  const envelope = await sealEnvelope(text, publicKeyJwk)
  return Buffer.from(JSON.stringify(envelope), 'utf8').toString('base64')
}
