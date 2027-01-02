import {
  CONNECTION_WAITING_MAX_BYTES,
  SOUND_WAITING_MAX_BYTES,
  SOUND_WAITING_MAX_MS,
  STREAM_WAITING_MAX_BYTES,
} from './limits.js'
import type { LinkMeter } from './link-meter.js'

/** Gives the next number of the stream. Called when a message starts to leave, never before. */
export type NextNumber = () => number

/** Something a stream wants to send: one message, or a config and the picture it is for. */
export interface Outgoing {
  /** What it weighs while it waits. */
  readonly bytes: number
  /**
   * The messages for the carrier, in pieces. Called once, when the first of them is about to leave:
   * what overtook it already has its number.
   */
  encode(next: NextNumber): readonly Uint8Array[]
  /** Its last piece was handed to the carrier, which had taken `position` bytes by then. */
  sent?(position: number): void
}

/** A picture; `first` when its stream shows nothing yet. */
export interface OutgoingPicture extends Outgoing {
  readonly first: boolean
}

/** Sound: a frame, with its config when that is new. */
export interface OutgoingSound extends Outgoing {
  readonly durationMs: number
}

/** What waits for one stream, oldest first. Pictures are never overtaken by pictures. */
interface Lane {
  readonly sound: OutgoingQueue<OutgoingSound>
  readonly pictures: OutgoingQueue<OutgoingPicture>
  readonly stills: OutgoingQueue<Outgoing>
  /** Behind every picture of every stream: a value that waits is replaced by its sender. */
  readonly values: OutgoingQueue<Outgoing>
  number: number
}

type LaneQueue = OutgoingQueue<Outgoing>

interface Turn {
  readonly lane: Lane
  readonly queue: LaneQueue
  readonly takesTurn: boolean
}

/** What goes before the ordinary pictures, in this order. */
const URGENT_FIRST: readonly ((lane: Lane) => LaneQueue | null)[] = [
  (lane) => lane.sound,
  (lane) => (lane.pictures.head?.first === true ? lane.pictures : null),
  (lane) => lane.stills,
]

const U32 = 0x1_0000_0000

/**
 * One kind of one stream. Mutable on purpose, like every queue of this folder: pieces pass here at
 * the rate of the video, and nothing it holds is handed out before it leaves.
 */
class OutgoingQueue<T extends Outgoing> {
  private items: T[] = []
  /** The pieces of the head that are left, once it started. */
  private pieces: readonly Uint8Array[] | null = null
  private weight = 0

  get head(): T | undefined {
    return this.items[0]
  }

  get length(): number {
    return this.items.length
  }

  get bytes(): number {
    return this.weight
  }

  push(item: T): void {
    this.items.push(item)
    this.weight += item.bytes
  }

  /** The next piece; `done` is its message when that was the last one. */
  take(next: NextNumber): { readonly piece?: Uint8Array; readonly done?: T } {
    const head = this.head
    if (head === undefined) return {}
    const [piece, ...rest] = this.pieces ?? head.encode(next)
    if (rest.length > 0) {
      this.pieces = rest
      return { piece }
    }
    this.pieces = null
    this.items.shift()
    this.weight -= head.bytes
    return { piece, done: head }
  }

  /** Gives up the oldest while there is too much. One that is leaving stays. */
  shedOldest(tooMuch: (items: readonly T[]) => boolean): readonly T[] {
    const gone: T[] = []
    const from = this.pieces === null ? 0 : 1
    while (this.items.length > from && tooMuch(this.items)) {
      const [oldest] = this.items.splice(from, 1)
      if (oldest === undefined) break
      this.weight -= oldest.bytes
      gone.push(oldest)
    }
    return gone
  }

  /** Gives up everything but what `keep` holds on to, a message half sent included. */
  clear(keep: (item: T) => boolean): readonly T[] {
    const [head] = this.items
    const gone = this.items.filter((item) => !keep(item))
    this.items = this.items.filter(keep)
    if (head !== this.items[0]) this.pieces = null
    this.weight = this.items.reduce((sum, item) => sum + item.bytes, 0)
    return gone
  }
}

/** One stream's place in the scheduler. */
export interface StreamLane<P extends OutgoingPicture> {
  /** Pictures waiting, the one that is leaving included. */
  readonly waitingPictures: number
  readonly waitingBytes: number
  /** What more may wait for it: within its own limit, and within that of the connection. */
  readonly roomBytes: number
  /** Queued together: none leaves before all of them wait. */
  pictures(items: readonly P[]): void
  /**
   * Sound that waits too long, or weighs too much, is given up from the oldest on: played after it
   * was due it would only push the rest back. @returns what will not leave.
   */
  sound(item: OutgoingSound): readonly OutgoingSound[]
  /** Gives the sound up that waits. One frame that is leaving still does. */
  dropSound(): readonly OutgoingSound[]
  still(item: Outgoing): void
  /**
   * Something that leaves only when no sound and no picture of any stream waits. It is not given up
   * with the rest of a source: its sender decides, when it is about to leave, what it still says.
   */
  value(item: Outgoing): void
  /**
   * Gives waiting pictures up, a half-sent one included: the next picture of the stream replaces it
   * at the reader. @returns those that will not leave whole.
   */
  dropPictures(keep: (item: P) => boolean): readonly P[]
  /** The stream goes over to another source: its sound and stills of the old one do not leave. */
  dropRest(): void
  close(): void
}

export interface SchedulerOutput {
  /** Hands one message to the carrier. `false`: the connection is over, stop. */
  send(message: string | Uint8Array): boolean
  now(): number
}

/** Messages for {@link MediaScheduler.fillWith}. */
export interface Filler {
  /** Whether one more message may be on its way, whoever it is from. */
  readonly hasRoom: boolean
  next(): Uint8Array
}

/**
 * Decides which piece leaves next, for all streams of ONE connection (planning#1368). Both carriers
 * deliver in order, so what is handed over can no longer be overtaken: as little as possible is.
 *
 * The order: text; sound; the first picture of a stream that shows nothing yet; stills; then the
 * other pictures, one piece per stream in turn; then values; and filler, when there is none of these.
 */
export class MediaScheduler {
  private readonly control: string[] = []
  /** In the order of their turns: a stream that sent a piece of an ordinary picture goes last. */
  private lanes: readonly Lane[] = []
  private pumping = false
  private filler: Filler | null = null

  constructor(
    private readonly meter: LinkMeter,
    private readonly output: SchedulerOutput,
  ) {}

  get waitingControl(): number {
    return this.control.length
  }

  get idle(): boolean {
    return this.control.length === 0 && this.lanes.every((lane) => queuesOf(lane).every(isEmpty))
  }

  text(message: string): void {
    this.control.push(message)
    this.pump()
  }

  /**
   * Messages that no page waits for, to find out what the link carries, until `null`: one leaves only
   * when nothing else waits. They do not make the connection busy.
   */
  fillWith(filler: Filler | null): void {
    this.filler = filler
    this.pump()
  }

  openLane<P extends OutgoingPicture>(): StreamLane<P> {
    const pictures = new OutgoingQueue<P>()
    const lane: Lane = {
      sound: new OutgoingQueue<OutgoingSound>(),
      pictures,
      stills: new OutgoingQueue<Outgoing>(),
      values: new OutgoingQueue<Outgoing>(),
      number: 0,
    }
    this.lanes = [...this.lanes, lane]
    const lanes = (): readonly Lane[] => this.lanes
    const push = <T extends Outgoing>(queue: OutgoingQueue<T>, ...items: readonly T[]): void => {
      if (!this.lanes.includes(lane)) return
      for (const item of items) queue.push(item)
      this.pump()
    }
    return {
      get waitingPictures() {
        return lane.pictures.length
      },
      get waitingBytes() {
        return bytesOf(lane)
      },
      get roomBytes() {
        const inAll = lanes().reduce((sum, other) => sum + bytesOf(other), 0)
        const own = STREAM_WAITING_MAX_BYTES - bytesOf(lane)
        return Math.min(own, CONNECTION_WAITING_MAX_BYTES - inAll)
      },
      pictures: (items) => push(pictures, ...items),
      sound: (item) => {
        push(lane.sound, item)
        return lane.sound.shedOldest(
          (waiting) =>
            waiting.reduce((sum, { durationMs }) => sum + durationMs, 0) > SOUND_WAITING_MAX_MS ||
            waiting.reduce((sum, { bytes }) => sum + bytes, 0) > SOUND_WAITING_MAX_BYTES,
        )
      },
      dropSound: () => lane.sound.shedOldest(() => true),
      still: (item) => push(lane.stills, item),
      value: (item) => push(lane.values, item),
      dropPictures: (keep) => pictures.clear(keep),
      dropRest: () => {
        lane.sound.clear(() => false)
        lane.stills.clear(() => false)
      },
      close: () => {
        this.lanes = this.lanes.filter((other) => other !== lane)
      },
    }
  }

  /** Hands over what there is room for. Called again whenever something arrived at the other side. */
  pump(): void {
    // A carrier may confirm from inside `send`, and a message may queue another from `sent`.
    if (this.pumping) return
    this.pumping = true
    try {
      while (this.sendNext()) {
        // One message per turn: what was queued meanwhile may go first.
      }
    } finally {
      this.pumping = false
    }
  }

  /**
   * Room is asked for a whole piece before anything is encoded: a message that is numbered and then
   * waits would be overtaken by one with a higher number.
   */
  private sendNext(): boolean {
    // What filler has in front of a picture is not waited for: the link is being filled on purpose.
    if (!this.meter.hasRoom && this.filler?.hasRoom !== true) return false
    const text = this.control.shift()
    if (text !== undefined) return this.hand(text, Buffer.byteLength(text))
    const turn = this.nextTurn()
    if (turn === null) return this.sendFiller()
    const { lane, queue, takesTurn } = turn
    const { piece, done } = queue.take(() => {
      lane.number = (lane.number + 1) % U32
      return lane.number
    })
    // Sound does not: it comes before every turn, and its stream would never send a picture.
    if (takesTurn) this.lanes = [...this.lanes.filter((other) => other !== lane), lane]
    const goesOn = piece === undefined || this.hand(piece, piece.byteLength)
    done?.sent?.(this.meter.handedBytes)
    return goesOn
  }

  private sendFiller(): boolean {
    if (this.filler?.hasRoom !== true) return false
    const message = this.filler.next()
    return this.hand(message, message.byteLength)
  }

  private nextTurn(): Turn | null {
    for (const queueOf of URGENT_FIRST) {
      for (const lane of this.lanes) {
        const queue = queueOf(lane)
        if (queue !== null && !isEmpty(queue)) return { lane, queue, takesTurn: false }
      }
    }
    const lane = this.lanes.find(({ pictures }) => !isEmpty(pictures))
    if (lane !== undefined) return { lane, queue: lane.pictures, takesTurn: true }
    const valued = this.lanes.find(({ values }) => !isEmpty(values))
    return valued === undefined ? null : { lane: valued, queue: valued.values, takesTurn: false }
  }

  private hand(message: string | Uint8Array, bytes: number): boolean {
    // Counted first: a carrier may confirm it before `send` returns.
    this.meter.handed(bytes, this.output.now())
    return this.output.send(message)
  }
}

const queuesOf = (lane: Lane): readonly LaneQueue[] => [
  lane.sound,
  lane.pictures,
  lane.stills,
  lane.values,
]
const bytesOf = (lane: Lane): number => queuesOf(lane).reduce((sum, queue) => sum + queue.bytes, 0)
const isEmpty = (queue: LaneQueue): boolean => queue.length === 0
