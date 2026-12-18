import {
  constants,
  createDecipheriv,
  generateKeyPairSync,
  type KeyObject,
  privateDecrypt,
} from 'node:crypto'
import type { IScopedLogger } from '@dominevo/types'
import { vi } from 'vitest'

export interface PhoneKey {
  readonly privateKey: KeyObject
  readonly jwk: string
}

/** A key shaped like the phone's: RSA-2048, JWK `{kty, n, e, alg, ext}`. */
export function phoneKey(): PhoneKey {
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

/** The phone's extension, in Node: opens the `e` blob and parses the plaintext. */
export function openEnvelope(encoded: string, privateKey: KeyObject): Record<string, unknown> {
  const wire: Wire = JSON.parse(Buffer.from(encoded, 'base64').toString('utf8'))
  const aesKey = privateDecrypt(
    { key: privateKey, oaepHash: 'sha256', padding: constants.RSA_PKCS1_OAEP_PADDING },
    Buffer.from(wire.k, 'base64'),
  )
  const decipher = createDecipheriv('aes-256-gcm', aesKey, Buffer.from(wire.i, 'base64'))
  decipher.setAuthTag(Buffer.from(wire.t, 'base64'))
  const text = Buffer.concat([
    decipher.update(Buffer.from(wire.p, 'base64')),
    decipher.final(),
  ]).toString('utf8')
  return JSON.parse(text)
}

export type SpyLogger = IScopedLogger & {
  readonly debug: ReturnType<typeof vi.fn>
  readonly info: ReturnType<typeof vi.fn>
  readonly warn: ReturnType<typeof vi.fn>
  readonly error: ReturnType<typeof vi.fn>
}

export function spyLogger(): SpyLogger {
  const log = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    child: vi.fn(),
    withTags: vi.fn(),
  }
  // eslint-disable-next-line @typescript-eslint/consistent-type-assertions -- IScopedLogger test double
  return log as unknown as SpyLogger
}
