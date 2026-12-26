/**
 * Pieces: a message over the piece size is cut, so that one big picture never holds up the other
 * streams of the connection, on either carrier.
 *
 * Every piece repeats the whole header; all but the last carry `more`. The carriers deliver in order
 * and lose nothing, so a piece needs no index. Pieces of different streams mix, and so do those of
 * different kinds of one stream (sound overtakes a picture): a message is followed per stream AND
 * kind. A sender may give a message up half way; the next one of that stream and kind replaces it.
 */
import {
  type MediaHeaderInput,
  type MediaMessage,
  type ReadMessage,
  encodeMediaPiece,
  readMediaMessage,
} from './header.js'
import {
  MEDIA_HEADER_BYTES,
  MEDIA_KIND_MAX_BYTES,
  MEDIA_MAX_PIECES,
  MEDIA_MAX_WAITING_BYTES,
  MEDIA_MAX_WAITING_MESSAGES,
  MEDIA_PIECE_MAX_BYTES,
  MEDIA_WAITING_PIECE_COST,
  type MediaKind,
} from './limits.js'
import { type MediaRefusalReason, requireInteger } from './result.js'

/** The messages to put on the carrier, in order: one when it fits. */
export function encodeMediaPieces(
  header: MediaHeaderInput,
  payload: Uint8Array,
  pieceMaxBytes: number = MEDIA_PIECE_MAX_BYTES,
): readonly Uint8Array[] {
  requireInteger(`${header.kind} payload`, payload.byteLength, 1, MEDIA_KIND_MAX_BYTES[header.kind])
  const room =
    requireInteger('piece size', pieceMaxBytes, MEDIA_HEADER_BYTES + 1, MEDIA_PIECE_MAX_BYTES) -
    MEDIA_HEADER_BYTES
  const count = requireInteger(
    'number of pieces',
    Math.ceil(payload.byteLength / room),
    1,
    MEDIA_MAX_PIECES,
  )
  return Array.from({ length: count }, (_, at) =>
    encodeMediaPiece(header, payload.subarray(at * room, (at + 1) * room), at < count - 1),
  )
}

/** The last word on one stream and kind. Only an unfinished, unrefused message holds pieces. */
interface FollowedMessage {
  readonly stream: number
  readonly seq: number
  readonly run: number
  readonly epoch: number
  readonly refusedFor: MediaRefusalReason | null
  /** Its last piece came. Kept only behind a message left unfinished, whose late pieces it refuses. */
  readonly ended: boolean
  /** An earlier message of this stream and kind was left unfinished. */
  readonly followsUnfinished: boolean
  /** Copies: the carrier may reuse the buffer it handed over. */
  readonly pieces: Uint8Array[]
  bytes: number
}

export interface ReassemblyOptions {
  /** What the peer may send: `HUB_TO_PAGE_KINDS` in the page, `PAGE_TO_HUB_KINDS` on the hub. */
  readonly accept: readonly MediaKind[]
  readonly maxWaitingBytes?: number
}

/** `abandonedSeq`: an unfinished message this one replaced, for the log. */
export type ReassemblyOutcome =
  | {
      readonly status: 'complete'
      readonly message: MediaMessage
      readonly abandonedSeq: number | null
    }
  | { readonly status: 'pending'; readonly abandonedSeq: number | null }
  /** From a later version of the protocol, or of a forgotten stream: not a fault. */
  | { readonly status: 'skipped' }
  /** This piece, and every later piece of the same message, up to its last. */
  | { readonly status: 'refused'; readonly reason: MediaRefusalReason }

function joined(pieces: readonly Uint8Array[], length: number): Uint8Array {
  const whole = new Uint8Array(length)
  pieces.reduce((at, piece) => {
    whole.set(piece, at)
    return at + piece.byteLength
  }, 0)
  return whole
}

const refusal = (reason: MediaRefusalReason): ReassemblyOutcome => ({ status: 'refused', reason })

/** Sequence numbers go round at 32 bits: the shorter way round tells which is newer. */
const isNewer = (seq: number, than: number): boolean => {
  const ahead = (seq - than) >>> 0
  return ahead !== 0 && ahead < 0x8000_0000
}

/**
 * Puts the pieces of ONE connection back together. A message is `complete` only when each piece of
 * it that could be read was taken: a refused piece refuses the rest of its message, and so does a
 * piece of another run or epoch. A newer message ends an unfinished one of its stream and kind, whose
 * late pieces are refused as `out-of-order`.
 *
 * An `unreadable` message names no stream, so the message it belonged to cannot be refused: the
 * connection is to be closed with `MEDIA_CLOSE_CODES['protocol-error']`.
 *
 * The one mutable object of this folder, on purpose: a picture comes in up to 69 pieces and many
 * streams share the table, so a new table per piece would cost more than the pictures. Nothing it
 * holds is handed out before the message is complete.
 */
export class MediaReassembler {
  private readonly followed = new Map<string, FollowedMessage>()
  /** One bit per stream id, 8 KB whatever a peer does: an id is never reused on a connection. */
  private readonly forgotten = new Uint8Array(0x1_0000 / 8)
  private waitingBytes = 0
  private overrun = false

  constructor(private readonly options: ReassemblyOptions) {}

  /**
   * Takes one message from the carrier. Never throws, and never reserves memory a peer only claimed.
   *
   * More than `MEDIA_MAX_WAITING_MESSAGES` messages to follow is beyond any stream limit: from then
   * on every message is refused with `overrun`, and the connection is to be closed with
   * `MEDIA_CLOSE_CODES['protocol-error']`. `too-much-waiting` is only about this one message.
   */
  take(bytes: Uint8Array): ReassemblyOutcome {
    if (this.overrun) return refusal('overrun')
    const read = readMediaMessage(bytes)
    if (!read.ok) {
      return read.reason === 'unknown-kind' ? { status: 'skipped' } : refusal('unreadable')
    }
    const { header, payload } = read.value
    if (this.isForgotten(header.stream)) return { status: 'skipped' }
    if (!this.options.accept.includes(header.kind)) return refusal('unexpected-kind')
    const key = `${header.stream}/${header.kind}`
    const previous = this.followed.get(key) ?? null
    const held = previous?.seq === header.seq && !previous.ended ? previous : null
    if (previous !== null && held === null) {
      if (!isNewer(header.seq, previous.seq)) return refusal('out-of-order')
      this.drop(key, previous)
    }
    const abandoned = held === null && previous?.ended === false && previous.refusedFor === null
    const abandonedSeq = abandoned ? previous.seq : null
    const followsUnfinished = held?.followsUnfinished ?? previous !== null
    const { stream, seq, run, epoch, flags } = header
    const entry = { stream, seq, run, epoch, followsUnfinished, pieces: [], bytes: 0 }

    const refusedFor = held?.refusedFor ?? this.reasonAgainst(read.value, held)
    if (refusedFor === null && flags.more) {
      const target = held ?? { ...entry, refusedFor, ended: false }
      if (held === null && !this.store(key, target)) return refusal('overrun')
      this.append(target, payload)
      return { status: 'pending', abandonedSeq }
    }
    // The message is over, or refused: what came of it is freed, what must be remembered stays.
    if (held !== null) this.drop(key, held)
    const remember = flags.more || followsUnfinished
    if (remember && !this.store(key, { ...entry, refusedFor, ended: !flags.more })) {
      return refusal('overrun')
    }
    if (refusedFor !== null) return refusal(refusedFor)
    const whole =
      held === null ? payload : joined([...held.pieces, payload], held.bytes + payload.byteLength)
    return { status: 'complete', message: { header, payload: whole }, abandonedSeq }
  }

  /** A closed stream leaves nothing waiting, and its messages still on the way are `skipped`. */
  forget(stream: number): void {
    this.forgotten[stream >> 3] = (this.forgotten[stream >> 3] ?? 0) | (1 << (stream & 7))
    for (const [key, entry] of this.followed) if (entry.stream === stream) this.drop(key, entry)
  }

  private isForgotten(stream: number): boolean {
    return (((this.forgotten[stream >> 3] ?? 0) >> (stream & 7)) & 1) === 1
  }

  private reasonAgainst(
    read: ReadMessage,
    held: FollowedMessage | null,
  ): MediaRefusalReason | null {
    if (read.refusal !== null) return read.refusal
    const { kind, flags, run, epoch } = read.header
    if (held !== null && (held.run !== run || held.epoch !== epoch)) return 'malformed'
    const size = read.payload.byteLength
    if ((held?.bytes ?? 0) + size > MEDIA_KIND_MAX_BYTES[kind]) return 'too-large'
    if ((held?.pieces.length ?? 0) + 1 > MEDIA_MAX_PIECES) return 'too-many-pieces'
    const limit = this.options.maxWaitingBytes ?? MEDIA_MAX_WAITING_BYTES
    const after = this.waitingBytes + size + MEDIA_WAITING_PIECE_COST
    return flags.more && after > limit ? 'too-much-waiting' : null
  }

  private append(entry: FollowedMessage, payload: Uint8Array): void {
    entry.pieces.push(new Uint8Array(payload))
    entry.bytes += payload.byteLength
    this.waitingBytes += payload.byteLength + MEDIA_WAITING_PIECE_COST
  }

  private store(key: string, entry: FollowedMessage): boolean {
    if (this.followed.size >= MEDIA_MAX_WAITING_MESSAGES) {
      this.overrun = true
      this.followed.clear()
      this.waitingBytes = 0
      return false
    }
    this.followed.set(key, entry)
    return true
  }

  private drop(key: string, entry: FollowedMessage): void {
    this.followed.delete(key)
    this.waitingBytes -= entry.bytes + entry.pieces.length * MEDIA_WAITING_PIECE_COST
  }
}
