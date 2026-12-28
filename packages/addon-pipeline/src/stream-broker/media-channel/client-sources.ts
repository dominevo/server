import { createHmac, timingSafeEqual } from 'node:crypto'
import { CLIENT_SOURCES_MAX } from './limits.js'
import { isHomeOrMesh } from './own-addresses.js'
import type { SourceAddress, UdpSocketPort } from './werift-internals.js'

const HEADER_BYTES = 20
const COOKIE = 0x2112a442
const CLASS_BITS = 0x0110
const REQUEST = 0
const INDICATION = 0x0010
const USERNAME = 0x0006
const MESSAGE_INTEGRITY = 0x0008
const INTEGRITY_BYTES = 20

const isStun = (data: Buffer): boolean =>
  data.length >= HEADER_BYTES && (data[0] ?? 0xff) < 4 && data.readUInt32BE(4) === COOKIE

/** Names this session and is signed with its password, which only the answer had. */
function isSignedFor(data: Buffer, username: string, password: string): boolean {
  let named = false
  for (let at = HEADER_BYTES; at + 4 <= data.length; ) {
    const type = data.readUInt16BE(at)
    const length = data.readUInt16BE(at + 2)
    const value = data.subarray(at + 4, at + 4 + length)
    if (value.length !== length) return false
    if (type === USERNAME) named = value.toString('utf8') === username
    if (type === MESSAGE_INTEGRITY) {
      if (!named || length !== INTEGRITY_BYTES) return false
      // Signed as if the message ended with the signature.
      const signed = Buffer.from(data.subarray(0, at))
      signed.writeUInt16BE(at + 4 + INTEGRITY_BYTES - HEADER_BYTES, 2)
      return timingSafeEqual(createHmac('sha1', password).update(signed).digest(), value)
    }
    at += 4 + length + ((4 - (length % 4)) % 4)
  }
  return false
}

export interface ClientSourcesInput {
  readonly localUfrag: string
  readonly localPassword: string
  readonly remoteUfrag: string
  /** The client's own software was heard. */
  readonly heard: () => void
}

/**
 * Who may be heard on the sockets of one connection. A question must be signed with the password of
 * the answer and come from home or from the mesh.
 * Anything else must come from a place that was let in this way.
 */
export class ClientSources {
  private readonly known = new Set<string>()
  private readonly username: string

  constructor(private readonly input: ClientSourcesInput) {
    this.username = `${input.localUfrag}:${input.remoteUfrag}`
  }

  guard(socket: UdpSocketPort): void {
    const inner = socket.onData
    socket.onData = (data, from) => {
      if (this.admits(data, from)) inner(data, from)
    }
  }

  admits(data: Buffer, from: SourceAddress): boolean {
    const source = `${from[0]}|${String(from[1])}`
    if (!isStun(data)) return this.known.has(source)
    const kind = data.readUInt16BE(0) & CLASS_BITS
    if (kind === INDICATION) return false
    if (kind !== REQUEST) return this.known.has(source)
    if (!isHomeOrMesh(from[0])) return false
    if (!isSignedFor(data, this.username, this.input.localPassword)) return false
    if (!this.known.has(source)) {
      if (this.known.size >= CLIENT_SOURCES_MAX) return false
      this.known.add(source)
    }
    this.input.heard()
    return true
  }
}
