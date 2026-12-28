import { createHash, createSign, X509Certificate } from 'node:crypto'
import { CipherContext, HashAlgorithm, SignatureAlgorithm } from 'werift'
import type { DtlsSocket, DtlsTransport, HandshakeMessage } from '../../werift-structures.js'

export interface Identity {
  readonly key: string
  readonly certificate: Buffer
}

export async function identity(): Promise<Identity> {
  const made = await CipherContext.createSelfSignedCertificateWithKey({
    hash: HashAlgorithm.sha256_4,
    signature: SignatureAlgorithm.ecdsa_3,
  })
  return { key: made.keyPem, certificate: Buffer.from(new X509Certificate(made.certPem).raw) }
}

export const hexOf = (certificate: Buffer, hash = 'sha256'): string =>
  (createHash(hash).update(certificate).digest('hex').toUpperCase().match(/../g) ?? []).join(':')

const uint24 = (value: number): Buffer =>
  Buffer.from([value >> 16, (value >> 8) & 255, value & 255])
const uint16 = (value: number): Buffer => Buffer.from([value >> 8, value & 255])

export const message = (type: number, fragment: Buffer): HandshakeMessage => ({
  msg_type: type,
  fragment,
  serialize: () => Buffer.concat([Buffer.from([type]), fragment]),
})

export const certificateMessage = (certificate: Buffer): HandshakeMessage =>
  message(
    11,
    Buffer.concat([uint24(certificate.length + 3), uint24(certificate.length), certificate]),
  )

export const random = (byte: number) => ({ serialize: () => Buffer.alloc(32, byte) })
export const CURVE_AND_KEY = Buffer.concat([Buffer.from([3, 0, 23, 65]), Buffer.alloc(65, 7)])

/** The algorithm, the length and the signature, as both messages with one have them. */
export function signed(key: string, parts: readonly Buffer[]): Buffer {
  const sign = createSign('sha256')
  for (const part of parts) sign.update(part)
  const signature = sign.sign(key)
  return Buffer.concat([Buffer.from([4, 3]), uint16(signature.length), signature])
}

/** What a server signs: the randoms of both sides and its key. */
export const serverKey = (key: string, theirs = 2): HandshakeMessage => {
  const parts = [random(1).serialize(), random(theirs).serialize(), CURVE_AND_KEY]
  return message(12, Buffer.concat([CURVE_AND_KEY, signed(key, parts)]))
}

export interface FakeSocket extends DtlsSocket {
  /** The types of the messages the stack was given, in order. */
  readonly given: number[]
  readonly read: string[]
}

/** A socket of the stack: it keeps the first message of a type, as the real one. */
export function fakeSocket(before: readonly HandshakeMessage[] = []): FakeSocket {
  const cache = [...before]
  const given: number[] = []
  const read: string[] = []
  return {
    given,
    read,
    options: {},
    cipher: { localRandom: random(1), remoteRandom: random(2) },
    dtls: { sortedHandshakeCache: cache },
    onData: { execute: (data) => void read.push(data.toString()) },
    onHandleHandshakes: async (messages) => {
      for (const one of messages) {
        given.push(one.msg_type)
        if (one.msg_type !== 20 && !cache.some((had) => had.msg_type === one.msg_type))
          cache.push(one)
      }
    },
  }
}

export function transportOf(
  role: 'client' | 'server',
  fingerprints: readonly { readonly algorithm: string; readonly value: string }[],
): DtlsTransport {
  return {
    role,
    remoteParameters: { fingerprints },
    dataReceiver: () => {},
    onStateChange: { subscribe: () => {} },
    iceTransport: {
      connection: {
        stunServer: undefined,
        localUsername: 'hub',
        localPassword: 'password',
        userHistory: {},
        protocols: [],
        ensureProtocol: () => {},
      },
    },
  }
}
