import type { MediaByeReason } from '@dominevo/types'
import type { MediaCarrier, MediaCarrierKind } from '../../carrier.js'
import type { FakeClock } from './fake-clock.js'

export interface PathShape {
  readonly bitsPerSecond: number
  readonly roundTripMs: number
  /** One packet in so many is lost. Only the channel model loses packets. */
  readonly loseOneIn?: number
  /** A path whose speed changes: when so many bits that begin to leave at `from` are out. */
  leavesAt?(from: number, bits: number): number
}

/** One direction of a path: one byte after the other, then half a round trip. */
class Wire {
  private freeAt = 0

  constructor(
    private readonly clock: FakeClock,
    readonly path: PathShape,
  ) {}

  carry(bytes: number, arrived: () => void): void {
    const from = Math.max(this.freeAt, this.clock.now())
    const takes = (bytes * 8 * 1000) / this.path.bitsPerSecond
    this.freeAt = this.path.leavesAt?.(from, bytes * 8) ?? from + takes
    this.clock.after(this.freeAt + this.path.roundTripMs / 2 - this.clock.now(), arrived)
  }
}

export interface ModelCarrier extends MediaCarrier {
  /** What the page gets, and what the hub is told about it. */
  onArrived: (message: string | Uint8Array) => void
  onConfirmed: (total: number) => void
  readonly closed: boolean
  readonly closedWith: MediaByeReason | null
}

const sizeOf = (message: string | Uint8Array): number =>
  typeof message === 'string' ? Buffer.byteLength(message) : message.byteLength

abstract class BaseModel implements ModelCarrier {
  onArrived: ModelCarrier['onArrived'] = () => {}
  onConfirmed: ModelCarrier['onConfirmed'] = () => {}
  closed = false
  closedWith: MediaByeReason | null = null
  protected handed = 0

  abstract readonly kind: MediaCarrierKind
  abstract send(message: string | Uint8Array): void

  close(reason: MediaByeReason | null): void {
    this.closed = true
    this.closedWith = reason
  }
}

/** A probe leaves with every so many bytes, and whenever none is on its way. */
const PROBE_EVERY_BYTES = 16 * 1024
const PROBE_BYTES = 10
const SOCKET_FRAME_BYTES = 40

/**
 * A web socket. The system takes everything at once and its own counter reads 0, as measured, so
 * nothing of what was handed over can be overtaken. What arrived is learned from control frames:
 * a ping after the message, which the browser answers by itself and in order.
 */
export class WebSocketModel extends BaseModel {
  readonly kind = 'web-socket'
  private readonly wire: Wire
  private probesOut = 0
  private probedUpTo = 0

  constructor(
    private readonly clock: FakeClock,
    private readonly path: PathShape,
  ) {
    super()
    this.wire = new Wire(clock, path)
  }

  send(message: string | Uint8Array): void {
    const bytes = sizeOf(message)
    this.handed += bytes
    // Extra per message and per packet of 1448 bytes.
    const onWire = bytes + SOCKET_FRAME_BYTES + Math.floor(bytes / 1448) * 52
    this.wire.carry(onWire, () => this.onArrived(message))
    if (this.probesOut === 0 || this.handed - this.probedUpTo >= PROBE_EVERY_BYTES) this.probe()
  }

  private probe(): void {
    const upTo = this.handed
    this.probesOut += 1
    this.probedUpTo = upTo
    this.wire.carry(PROBE_BYTES, () => {
      this.clock.after(this.path.roundTripMs / 2, () => {
        this.probesOut -= 1
        // The tail: what left after the last probe needs one of its own.
        if (this.probesOut === 0 && this.handed > this.probedUpTo) this.probe()
        this.onConfirmed(upTo)
      })
    })
  }
}

const PACKET_BYTES = 1200
const PACKET_OVERHEAD = 90
const PACKETS_PER_ROUND = 4

interface Packet {
  readonly bytes: number
  readonly end: number
  /** The message this packet completes. */
  readonly completes: string | Uint8Array | null
  arrived: boolean
}

/**
 * A data channel on the hub's own stack: packets of 1200 bytes, at most four per event, a window
 * that grows with every confirmation and is halved by a loss, and delivery in order: what follows a
 * lost packet waits one round trip for it. The confirmations of the stack say what arrived.
 */
export class DataChannelModel extends BaseModel {
  readonly kind = 'data-channel'
  private readonly wire: Wire
  private readonly queue: Packet[] = []
  /** On their way, oldest first, and those that arrived behind a lost one. */
  private readonly flight: Packet[] = []
  private inFlight = 0
  private window = 10 * PACKET_BYTES
  private threshold = Infinity
  private carried = 0

  constructor(
    private readonly clock: FakeClock,
    private readonly path: PathShape,
  ) {
    super()
    this.wire = new Wire(clock, path)
  }

  send(message: string | Uint8Array): void {
    const size = sizeOf(message)
    for (let at = 0; at < size; at += PACKET_BYTES) {
      const bytes = Math.min(PACKET_BYTES, size - at)
      this.handed += bytes
      const completes = at + bytes === size ? message : null
      this.queue.push({ bytes, end: this.handed, completes, arrived: false })
    }
    this.transmit()
  }

  private transmit(): void {
    for (let sent = 0; sent < PACKETS_PER_ROUND && this.inFlight < this.window; sent += 1) {
      const packet = this.queue.shift()
      if (packet === undefined) return
      this.flight.push(packet)
      this.inFlight += packet.bytes
      this.carry(packet, true)
    }
  }

  private carry(packet: Packet, mayBeLost: boolean): void {
    this.carried += 1
    const { loseOneIn, roundTripMs } = this.path
    const lost = mayBeLost && loseOneIn !== undefined && this.carried % loseOneIn === 0
    this.wire.carry(packet.bytes + PACKET_OVERHEAD, () => {
      if (!lost) return this.arrive(packet)
      this.clock.after(roundTripMs / 2, () => {
        this.threshold = Math.max(this.window / 2, 4 * PACKET_BYTES)
        this.window = this.threshold
        this.carry(packet, false)
      })
    })
  }

  private arrive(packet: Packet): void {
    packet.arrived = true
    let end = 0
    let bytes = 0
    while (this.flight[0]?.arrived === true) {
      const next = this.flight.shift()
      if (next === undefined) break
      end = next.end
      bytes += next.bytes
      if (next.completes !== null) this.onArrived(next.completes)
    }
    if (bytes === 0) return
    this.clock.after(this.path.roundTripMs / 2, () => {
      this.window += this.window < this.threshold ? bytes : (bytes * PACKET_BYTES) / this.window
      this.inFlight -= bytes
      this.transmit()
      this.onConfirmed(end)
    })
  }
}
