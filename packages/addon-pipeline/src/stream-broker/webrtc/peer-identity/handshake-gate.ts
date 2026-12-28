/**
 * The other end of a DTLS handshake is who wrote the description: it shows the certificate whose
 * fingerprint the description has, and signs this handshake with its key. The handshake ends only
 * then, so before it nothing is sent to the peer and nothing is taken from it.
 */
import { isCertificateOf } from './fingerprint.js'
import {
  certificateOf,
  HANDSHAKE,
  isClientWithKey,
  isServerWithKey,
  type ShownMessages,
} from './handshake-proof.js'
import type { DtlsSocket, DtlsTransport, HandshakeMessage } from './werift-structures.js'

export type PeerRefusal =
  | 'no fingerprint in the description'
  | 'no certificate'
  | 'another certificate'
  | 'no proof of the key'
  | 'a WebRTC stack that cannot be checked'

type Verdict = PeerRefusal | 'incomplete' | 'genuine'

/**
 * A datagram with a part of the proof may be lost: the peer then sends all of it again. After this many
 * ends without a whole proof it has none.
 */
const INCOMPLETE_MAX = 5

/** Our part of the server: what a client shows, in the order in which its keys are made. */
const OF_CLIENT = [
  HANDSHAKE.certificate,
  HANDSHAKE.clientKeyExchange,
  HANDSHAKE.certificateVerify,
] as const
const OF_SERVER: ReadonlySet<number> = new Set([
  HANDSHAKE.serverHello,
  HANDSHAKE.certificate,
  HANDSHAKE.serverKeyExchange,
  HANDSHAKE.certificateRequest,
])

class HandshakeGate {
  private readonly isServer: boolean
  /** The first message of each type: the handshake is made of these, and of no later one. */
  private readonly shown = new Map<number, HandshakeMessage>()
  /** How many of {@link OF_CLIENT} the stack has. */
  private passed = 0
  private incomplete = 0
  private end: HandshakeMessage | null = null
  private isRefused = false

  constructor(
    private readonly transport: DtlsTransport,
    private readonly socket: DtlsSocket,
    private readonly refused: (reason: PeerRefusal) => void,
  ) {
    this.isServer = transport.role === 'server'
  }

  install(): void {
    const { socket } = this
    if (this.isServer) socket.options.certificateRequest = true
    const handle = socket.onHandleHandshakes
    socket.onHandleHandshakes = (messages) => this.handle(messages, handle)
    const data = socket.onData.execute
    socket.onData.execute = (bytes) => {
      if (this.end !== null) data(bytes)
    }
  }

  private async handle(
    messages: readonly HandshakeMessage[],
    pass: DtlsSocket['onHandleHandshakes'],
  ): Promise<void> {
    if (this.isRefused) return
    if (this.end !== null) return this.again(messages, this.end, pass)
    const finished = messages.find((message) => message.msg_type === HANDSHAKE.finished)
    const due = this.isServer ? this.fromClient(messages) : this.fromServer(messages)
    if (due.length > 0) await pass(due)
    if (finished === undefined || this.end !== null || this.isRefused) return
    const verdict = this.verdict()
    if (verdict === 'genuine') {
      this.end = finished
      return pass([finished])
    }
    if (verdict !== 'incomplete') return this.refuse(verdict)
    this.incomplete += 1
    if (this.incomplete >= INCOMPLETE_MAX) this.refuse('no proof of the key')
  }

  /** Our last answer was lost, and the client repeats its end. Nothing else is part of it any more. */
  private async again(
    messages: readonly HandshakeMessage[],
    end: HandshakeMessage,
    pass: DtlsSocket['onHandleHandshakes'],
  ): Promise<void> {
    const same = messages.filter(
      (message) => message.msg_type === HANDSHAKE.finished && message.fragment.equals(end.fragment),
    )
    if (this.isServer && same.length > 0) await pass(same)
  }

  /** The keys depend on the order, and datagrams have none. */
  private fromClient(messages: readonly HandshakeMessage[]): readonly HandshakeMessage[] {
    const due = messages.filter((message) => message.msg_type === HANDSHAKE.clientHello)
    for (const message of messages) {
      if (OF_CLIENT.some((type) => type === message.msg_type)) this.keep(message)
    }
    for (; this.passed < OF_CLIENT.length; this.passed += 1) {
      const next = this.shown.get(OF_CLIENT[this.passed] ?? -1)
      if (next === undefined) break
      due.push(next)
    }
    return due
  }

  private fromServer(messages: readonly HandshakeMessage[]): readonly HandshakeMessage[] {
    return messages.filter(
      (message) =>
        message.msg_type !== HANDSHAKE.finished &&
        (!OF_SERVER.has(message.msg_type) || this.keep(message)),
    )
  }

  private keep(message: HandshakeMessage): boolean {
    if (this.shown.has(message.msg_type)) return false
    this.shown.set(message.msg_type, message)
    return true
  }

  private verdict(): Verdict {
    const { shown } = this
    const proof: ShownMessages = shown
    if (!shown.has(HANDSHAKE.certificate)) return 'incomplete'
    const certificate = certificateOf(proof)
    if (certificate === null) return 'no certificate'
    const lines = this.transport.remoteParameters?.fingerprints ?? []
    if (lines.length === 0) return 'no fingerprint in the description'
    if (!isCertificateOf(certificate, lines)) return 'another certificate'
    const signed = this.isServer ? HANDSHAKE.certificateVerify : HANDSHAKE.serverKeyExchange
    if (!shown.has(signed)) return 'incomplete'
    const has = this.isServer
      ? isClientWithKey(this.socket, proof, certificate)
      : isServerWithKey(this.socket, proof, certificate)
    return has ? 'genuine' : 'no proof of the key'
  }

  private refuse(reason: PeerRefusal): void {
    this.isRefused = true
    this.refused(reason)
    // The stack ends the connection for an error in the handshake.
    throw new Error(`the peer was refused: ${reason}`)
  }
}

/** Puts the check into a handshake that did not start yet. */
export function gateHandshake(
  transport: DtlsTransport,
  socket: DtlsSocket,
  refused: (reason: PeerRefusal) => void,
): void {
  new HandshakeGate(transport, socket, refused).install()
}
