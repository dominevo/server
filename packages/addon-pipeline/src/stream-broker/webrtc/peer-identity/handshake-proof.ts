import { createVerify, X509Certificate } from 'node:crypto'
import type { DtlsSocket, HandshakeMessage } from './werift-structures.js'

export const HANDSHAKE = {
  clientHello: 1,
  serverHello: 2,
  certificate: 11,
  serverKeyExchange: 12,
  certificateRequest: 13,
  certificateVerify: 15,
  clientKeyExchange: 16,
  finished: 20,
} as const

const NAMED_CURVE = 3
/** The numbers of TLS for the hashes a signature may use. */
const HASHES: ReadonlyMap<number, string> = new Map([
  [4, 'sha256'],
  [5, 'sha384'],
  [6, 'sha512'],
])
const SIGNATURES: ReadonlySet<number> = new Set([1, 3])

/** What a peer showed of itself in one handshake, by the type of the message. */
export type ShownMessages = ReadonlyMap<number, HandshakeMessage>

interface Signature {
  readonly hash: string
  readonly value: Buffer
}

/** `hash, algorithm, length, signature`, up to the end of the message. */
function signatureAt(message: Buffer, at: number): Signature | null {
  if (message.length < at + 4) return null
  const hash = HASHES.get(message.readUInt8(at))
  if (hash === undefined || !SIGNATURES.has(message.readUInt8(at + 1))) return null
  const value = message.subarray(at + 4)
  return value.length === message.readUInt16BE(at + 2) ? { hash, value } : null
}

function isSignedBy(certificate: Buffer, signature: Signature, parts: readonly Buffer[]): boolean {
  try {
    const verify = createVerify(signature.hash)
    for (const part of parts) verify.update(part)
    return verify.verify(new X509Certificate(certificate).publicKey, signature.value)
  } catch {
    return false
  }
}

/** The peer's own certificate, first in its list; `null` when it showed none. */
export function certificateOf(shown: ShownMessages): Buffer | null {
  const list = shown.get(HANDSHAKE.certificate)?.fragment
  if (list === undefined || list.length < 6) return null
  const certificate = list.subarray(6, 6 + list.readUIntBE(3, 3))
  return certificate.length > 0 && certificate.length === list.readUIntBE(3, 3) ? certificate : null
}

/** A DTLS server signs the randoms of both sides and the key it uses in this handshake. */
export function isServerWithKey(
  socket: DtlsSocket,
  shown: ShownMessages,
  certificate: Buffer,
): boolean {
  const message = shown.get(HANDSHAKE.serverKeyExchange)?.fragment
  const { localRandom, remoteRandom } = socket.cipher
  if (message === undefined || remoteRandom === undefined) return false
  if (message.length < 4 || message[0] !== NAMED_CURVE) return false
  const end = 4 + message.readUInt8(3)
  const signature = signatureAt(message, end)
  if (signature === null) return false
  const key = message.subarray(0, end)
  return isSignedBy(certificate, signature, [
    localRandom.serialize(),
    remoteRandom.serialize(),
    key,
  ])
}

/** A DTLS client signs every message of the handshake before its signature. */
export function isClientWithKey(
  socket: DtlsSocket,
  shown: ShownMessages,
  certificate: Buffer,
): boolean {
  const message = shown.get(HANDSHAKE.certificateVerify)?.fragment
  const signature = message === undefined ? null : signatureAt(message, 0)
  if (signature === null) return false
  const all = socket.dtls.sortedHandshakeCache
  const before = all.findIndex((part) => part.msg_type === HANDSHAKE.certificateVerify)
  if (before < 0) return false
  return isSignedBy(
    certificate,
    signature,
    all.slice(0, before).map((part) => part.serialize()),
  )
}
