import { isObject } from '../../../webrtc/peer-identity/werift-structures.js'
import type { SctpAssociation } from '../../werift-internals.js'

/** What carries the packets of one end, as the stack asks for it. */
interface PacketLine {
  onData?: (packet: Buffer) => void
  send(packet: Buffer): Promise<void>
  close(): void
}

/** One end of an association of the real stack, with nothing under it but a line of ours. */
export interface SctpEnd {
  readonly association: SctpAssociation
  readonly onReceive: { subscribe(heard: () => void): unknown }
  start(remotePort: number): Promise<void>
  stop(): Promise<void>
  send(streamId: number, ppId: number, data: Buffer): Promise<unknown>
}

/** The class of the stack's SCTP socket, found on a connection: the package does not export it. */
export interface SctpMaker {
  server(line: PacketLine): SctpEnd
  client(line: PacketLine): SctpEnd
}

const isMaker = (value: unknown): value is SctpMaker =>
  typeof value === 'function' &&
  'server' in value &&
  typeof value.server === 'function' &&
  'client' in value &&
  typeof value.client === 'function'

/** @param socket the SCTP socket of any connection of the real stack. */
export function sctpMakerOf(socket: object): SctpMaker {
  const proto: unknown = Object.getPrototypeOf(socket)
  const maker: unknown = isObject(proto) ? proto.constructor : null
  if (!isMaker(maker)) throw new Error('this stack makes its associations another way')
  return maker
}

const PORT = 5000
const STREAM = 1
/** Binary, as a data channel marks it. */
const BINARY = 53

/**
 * Two ends of the real stack joined by a line that loses nothing and takes its time: every packet
 * arrives `oneWayMs` after it was sent, either way. While the line `isCut` nothing that is sent on
 * it arrives, either way. The timers are the runner's.
 */
export class DelayedPair {
  readonly sender: SctpEnd
  oneWayMs: number
  isCut = false
  delivered = 0
  sent = 0
  private isOver = false
  private readonly receiver: SctpEnd
  private tick: ReturnType<typeof setInterval> | null = null

  constructor(maker: SctpMaker, oneWayMs: number) {
    this.oneWayMs = oneWayMs
    const [near, far]: [PacketLine, PacketLine] = [this.line(), this.line()]
    near.send = this.toward(far)
    far.send = this.toward(near)
    this.sender = maker.server(near)
    this.receiver = maker.client(far)
    this.receiver.onReceive.subscribe(() => {
      this.delivered += 1
    })
  }

  async start(): Promise<void> {
    await Promise.all([this.receiver.start(PORT), this.sender.start(PORT)])
  }

  /** One message of `bytes` every `everyMs`, as a stream of pictures. */
  streams(bytes: number, everyMs: number): void {
    this.tick = setInterval(() => {
      this.sent += 1
      this.sender.send(STREAM, BINARY, Buffer.alloc(bytes)).catch(() => undefined)
    }, everyMs)
  }

  async stop(): Promise<void> {
    this.isOver = true
    if (this.tick !== null) clearInterval(this.tick)
    await Promise.allSettled([this.sender.stop(), this.receiver.stop()])
  }

  private line(): PacketLine {
    return { send: () => Promise.resolve(), close: () => undefined }
  }

  private toward(other: PacketLine): PacketLine['send'] {
    return (packet) => {
      if (this.isCut) return Promise.resolve()
      const copy = Buffer.from(packet)
      setTimeout(() => {
        if (!this.isOver) other.onData?.(copy)
      }, this.oneWayMs)
      return Promise.resolve()
    }
  }
}
