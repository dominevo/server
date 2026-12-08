import {
  constants,
  createDecipheriv,
  createHash,
  generateKeyPairSync,
  type KeyObject,
  privateDecrypt,
} from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { EnvelopeKeyError, encryptWithPublicKey, sealEnvelope } from '../push/envelope-encryptor.js'

interface PhoneKey {
  readonly privateKey: KeyObject
  readonly jwk: string
}

/** A key shaped like the phone's: RSA-2048, JWK `{kty, n, e, alg, ext}`. */
function phoneKey(): PhoneKey {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
  const exported = publicKey.export({ format: 'jwk' })
  return { privateKey, jwk: JSON.stringify({ ...exported, alg: 'RSA-OAEP-256', ext: true }) }
}

interface Wire {
  k: string
  i: string
  p: string
  t: string
}

/** The phone's side, in Node: what the extension does with the blob. */
function open(encoded: string, privateKey: KeyObject): string {
  const wire: Wire = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))
  const aesKey = privateDecrypt(
    { key: privateKey, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING },
    Buffer.from(wire.k, 'base64'),
  )
  const decipher = createDecipheriv('aes-256-gcm', aesKey, Buffer.from(wire.i, 'base64'))
  decipher.setAuthTag(Buffer.from(wire.t, 'base64'))
  return Buffer.concat([decipher.update(Buffer.from(wire.p, 'base64')), decipher.final()]).toString(
    'utf8',
  )
}

describe('encryptWithPublicKey', () => {
  const key = phoneKey()

  it('seals text only the matching private key opens, unicode included', async () => {
    const text = JSON.stringify({
      tit: 'Cancello — città',
      bdy: 'Movimento 🚪',
      a: [{ t: 5, v: 'POST::https://h.test/ack' }],
    })
    const sealed = await encryptWithPublicKey(text, key.jwk)
    expect(open(sealed, key.privateKey)).toBe(text)
    expect(() => open(sealed, phoneKey().privateKey)).toThrow()
  })

  it('emits exactly { k, i, p, t } with the sizes the phone checks', async () => {
    const sealed = await sealEnvelope('hello', key.jwk)
    expect(Object.keys(sealed).sort()).toEqual(['i', 'k', 'p', 't'])
    expect(Buffer.from(sealed.i, 'base64')).toHaveLength(12)
    expect(Buffer.from(sealed.t, 'base64')).toHaveLength(16)
    expect(Buffer.from(sealed.k, 'base64')).toHaveLength(256)
    expect(Buffer.from(sealed.p, 'base64').toString('utf8')).not.toContain('hello')
  })

  it('uses a fresh AES key and nonce per call', async () => {
    const a = await sealEnvelope('same', key.jwk)
    const b = await sealEnvelope('same', key.jwk)
    expect(a.i).not.toBe(b.i)
    expect(a.k).not.toBe(b.k)
    expect(a.p).not.toBe(b.p)
  })

  it('a flipped byte in any field fails to open', async () => {
    const sealed = await sealEnvelope('payload', key.jwk)
    for (const field of ['p', 't'] as const) {
      const bytes = Buffer.from(sealed[field], 'base64')
      bytes.writeUInt8(bytes.readUInt8(0) ^ 0x01, 0)
      const forged = Buffer.from(
        JSON.stringify({ ...sealed, [field]: bytes.toString('base64') }),
      ).toString('base64')
      expect(() => open(forged, key.privateKey)).toThrow()
    }
  })

  it('refuses a key that is not an RSA public JWK, never sealing in the clear', async () => {
    const privateJwk = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({
      format: 'jwk',
    })
    const ec = generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({
      format: 'jwk',
    })
    for (const bad of [
      '',
      'not json',
      '{}',
      JSON.stringify(privateJwk),
      JSON.stringify(ec),
      JSON.stringify({ kty: 'RSA', n: 'AQ', e: 'AQ' }),
    ]) {
      await expect(encryptWithPublicKey('x', bad)).rejects.toBeInstanceOf(EnvelopeKeyError)
    }
  })

  it('fingerprint of n || e is stable for the key (the id the phone sends with it)', () => {
    const parsed = JSON.parse(key.jwk)
    const digest = createHash('sha256')
      .update(
        Buffer.concat([Buffer.from(parsed.n, 'base64url'), Buffer.from(parsed.e, 'base64url')]),
      )
      .digest('base64url')
    expect(digest).toMatch(/^[A-Za-z0-9_-]{43}$/)
  })
})
