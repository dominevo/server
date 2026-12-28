/**
 * The other end of the handshake is who made the offer (planning#1368). A real handshake passes in
 * `channel-door.spec.ts`; here are the ones that do not.
 *
 * Disarm: no comparison of the fingerprint -> "another certificate"; no `verify` -> "signed with
 * another key", "signed for another handshake".
 */
import { createHash, createSign, X509Certificate } from 'node:crypto'
import { CipherContext, HashAlgorithm, SignatureAlgorithm } from 'werift'
import { beforeAll, describe, expect, it } from 'vitest'
import { isClientOfOffer } from '../client-certificate.js'
import type { DtlsHandshake } from '../werift-internals.js'

interface Identity {
  readonly key: string
  readonly certificate: Buffer
  readonly fingerprint: string
}

async function identity(): Promise<Identity> {
  const made = await CipherContext.createSelfSignedCertificateWithKey({
    hash: HashAlgorithm.sha256_4,
    signature: SignatureAlgorithm.ecdsa_3,
  })
  const certificate = Buffer.from(new X509Certificate(made.certPem).raw)
  const hex = createHash('sha256').update(certificate).digest('hex').toUpperCase()
  return { key: made.keyPem, certificate, fingerprint: (hex.match(/../g) ?? []).join(':') }
}

const random = (byte: number) => ({ serialize: () => Buffer.alloc(32, byte) })
const CURVE_AND_KEY = Buffer.concat([Buffer.from([3, 0, 23, 65]), Buffer.alloc(65, 7)])

interface Shown {
  readonly certificate?: Buffer
  readonly signedBy: string
  readonly over?: number
  readonly cut?: number
}

function handshake({ certificate, signedBy, over = 2, cut = 0 }: Shown): DtlsHandshake {
  const signature = createSign('sha256')
    .update(random(1).serialize())
    .update(random(over).serialize())
    .update(CURVE_AND_KEY)
    .sign(signedBy)
  const head = Buffer.from([4, 3, 0, signature.length])
  const message = Buffer.concat([CURVE_AND_KEY, head, signature])
  return {
    cipher: {
      ...(certificate !== undefined ? { remoteCertificate: certificate } : {}),
      localRandom: random(1),
      remoteRandom: random(2),
    },
    dtls: {
      sortedHandshakeCache: [
        { msg_type: 11, fragment: Buffer.alloc(3) },
        { msg_type: 12, fragment: message.subarray(0, message.length - cut) },
      ],
    },
  }
}

describe('who is at the other end', () => {
  let page: Identity
  let other: Identity
  beforeAll(async () => {
    page = await identity()
    other = await identity()
  })

  it('the one with the certificate of the offer and its key', () => {
    const shown = handshake({ certificate: page.certificate, signedBy: page.key })
    expect(isClientOfOffer(shown, page.fingerprint)).toBe(true)
  })

  it.each([
    ['another certificate', () => ({ certificate: other.certificate, signedBy: other.key })],
    ['no certificate', () => ({ signedBy: page.key })],
    ['signed with another key', () => ({ certificate: page.certificate, signedBy: other.key })],
    [
      'signed for another handshake',
      () => ({ certificate: page.certificate, signedBy: page.key, over: 9 }),
    ],
    ['cut short', () => ({ certificate: page.certificate, signedBy: page.key, cut: 5 })],
  ])('not one with %s', (_what, shown) => {
    expect(isClientOfOffer(handshake(shown()), page.fingerprint)).toBe(false)
  })
})
