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
  type MediaHeader,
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

/** A message of which some pieces came. Refused: `refusedFor` is set and it holds no bytes. */
interface WaitingMessage {
  readonly stream: number
  readonly seq: number
  readonly refusedFor: MediaRefusalReason | null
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
  /** From a later version of the protocol: not a fault. */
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

/**
 * Puts the pieces of ONE connection back together. A message is `complete` only when every piece of
 * it was taken: a refused piece refuses the rest of its message.
 *
 * The one mutable object of this folder, on purpose: a picture comes in up to 69 pieces and many
 * streams share the table, so a new table per piece would cost more than the pictures. Nothing it
 * holds is handed out before the message is complete.
 */
export class MediaReassembler {
  private readonly waiting = new Map<string, WaitingMessage>()
  private waitingBytes = 0
  private overrun = false

  constructor(private readonly options: ReassemblyOptions) {}

  /**
   * Takes one message from the carrier. Never throws, and never reserves memory a peer only claimed.
   *
   * More than `MEDIA_MAX_WAITING_MESSAGES` unfinished messages is beyond any stream limit: from then
   * on every message is refused with `too-much-waiting`, and the connection is to be closed.
   */
  take(bytes: Uint8Array): ReassemblyOutcome {
    if (this.overrun) return refusal('too-much-waiting')
    const read = readMediaMessage(bytes)
    if (!read.ok) {
      return read.reason === 'unknown-kind' ? { status: 'skipped' } : refusal(read.reason)
    }
    const { header, payload } = read.value
    if (!this.options.accept.includes(header.kind)) return refusal('unexpected-kind')
    const key = `${header.stream}/${header.kind}`
    const previous = this.waiting.get(key) ?? null
    const held = previous?.seq === header.seq ? previous : null
    if (previous !== null && held === null) this.drop(key, previous)
    const abandonedSeq = held === null && previous?.refusedFor === null ? previous.seq : null

    const reason = held?.refusedFor ?? this.reasonAgainst(read.value, held)
    if (reason !== null) return this.refuse(key, header, held, reason)
    if (header.flags.more) {
      if (!this.keep(key, header, held, payload)) return refusal('too-much-waiting')
      return { status: 'pending', abandonedSeq }
    }
    if (held === null) return { status: 'complete', message: { header, payload }, abandonedSeq }
    this.drop(key, held)
    const whole = joined([...held.pieces, payload], held.bytes + payload.byteLength)
    return { status: 'complete', message: { header, payload: whole }, abandonedSeq }
  }

  /**
   * A closed stream leaves nothing waiting. Its id is never used again on this connection, so a
   * message of it still on the way is to be dropped BEFORE `take`.
   */
  forget(stream: number): void {
    for (const [key, entry] of this.waiting) if (entry.stream === stream) this.drop(key, entry)
  }

  private reasonAgainst(read: ReadMessage, held: WaitingMessage | null): MediaRefusalReason | null {
    if (read.refusal !== null) return read.refusal
    const size = read.payload.byteLength
    const { kind, flags } = read.header
    if ((held?.bytes ?? 0) + size > MEDIA_KIND_MAX_BYTES[kind]) return 'too-large'
    if ((held?.pieces.length ?? 0) + 1 > MEDIA_MAX_PIECES) return 'too-many-pieces'
    const limit = this.options.maxWaitingBytes ?? MEDIA_MAX_WAITING_BYTES
    const after = this.waitingBytes + size + MEDIA_WAITING_PIECE_COST
    return flags.more && after > limit ? 'too-much-waiting' : null
  }

  /** Frees what came and remembers the refusal until the last piece, or the next message. */
  private refuse(
    key: string,
    header: MediaHeader,
    held: WaitingMessage | null,
    reason: MediaRefusalReason,
  ): ReassemblyOutcome {
    if (held !== null) this.drop(key, held)
    if (!header.flags.more) return refusal(reason)
    const { stream, seq } = header
    const kept = this.store(key, { stream, seq, refusedFor: reason, pieces: [], bytes: 0 })
    return refusal(kept ? reason : 'too-much-waiting')
  }

  private keep(
    key: string,
    header: MediaHeader,
    held: WaitingMessage | null,
    payload: Uint8Array,
  ): boolean {
    const { stream, seq } = header
    const entry = held ?? { stream, seq, refusedFor: null, pieces: [], bytes: 0 }
    if (held === null && !this.store(key, entry)) return false
    entry.pieces.push(new Uint8Array(payload))
    entry.bytes += payload.byteLength
    this.waitingBytes += payload.byteLength + MEDIA_WAITING_PIECE_COST
    return true
  }

  private store(key: string, entry: WaitingMessage): boolean {
    if (this.waiting.size >= MEDIA_MAX_WAITING_MESSAGES) {
      this.overrun = true
      this.waiting.clear()
      this.waitingBytes = 0
      return false
    }
    this.waiting.set(key, entry)
    return true
  }

  private drop(key: string, entry: WaitingMessage): void {
    this.waiting.delete(key)
    this.waitingBytes -= entry.bytes + entry.pieces.length * MEDIA_WAITING_PIECE_COST
  }
}
