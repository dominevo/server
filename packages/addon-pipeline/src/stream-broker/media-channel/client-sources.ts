import { hasIntegrity, STUN_HEADER_BYTES } from '../webrtc/peer-identity/stun-integrity.js'
import type { SourceAddress, UdpSocketPort } from '../webrtc/peer-identity/werift-structures.js'
import { CLIENT_SOURCES_MAX } from './limits.js'
import { isHomeOrMesh } from './own-addresses.js'

const COOKIE = 0x2112a442
const CLASS_BITS = 0x0110
const REQUEST = 0
const INDICATION = 0x0010

const isStun = (data: Buffer): boolean =>
  data.length >= STUN_HEADER_BYTES && (data[0] ?? 0xff) < 4 && data.readUInt32BE(4) === COOKIE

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

  /** Names this session, with the password that only the answer had. */
  private passwordOf(username: string): string | undefined {
    return username === this.username ? this.input.localPassword : undefined
  }

  admits(data: Buffer, from: SourceAddress): boolean {
    const source = `${from[0]}|${String(from[1])}`
    if (!isStun(data)) return this.known.has(source)
    const kind = data.readUInt16BE(0) & CLASS_BITS
    if (kind === INDICATION) return false
    if (kind !== REQUEST) return this.known.has(source)
    if (!isHomeOrMesh(from[0])) return false
    if (!hasIntegrity(data, (name) => this.passwordOf(name))) return false
    if (!this.known.has(source)) {
      if (this.known.size >= CLIENT_SOURCES_MAX) return false
      this.known.add(source)
    }
    this.input.heard()
    return true
  }
}
