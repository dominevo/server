/**
 * Pieces: a message over the piece size is cut, so that one big picture never holds up the other
 * streams of the connection, on either carrier.
 *
 * Every piece repeats the whole header; all but the last carry `more`. The carriers deliver in order
 * and lose nothing, so a piece needs no index. Pieces of different streams mix, and so do those of
 * different kinds of one stream (sound overtakes a picture): a message is followed per stream AND
 * kind. A sender may give a message up half way; the next one of that stream and kind replaces it.
 *
 * The state is a value: each step takes one and returns the next.
 */
import {
  type MediaHeaderInput,
  type MediaMessage,
  decodeMediaMessage,
  encodeMediaPiece,
} from './header.js'
import {
  MEDIA_HEADER_BYTES,
  MEDIA_KIND_MAX_BYTES,
  MEDIA_MAX_PIECES,
  MEDIA_MAX_WAITING_BYTES,
  MEDIA_MAX_WAITING_MESSAGES,
  MEDIA_PIECE_MAX_BYTES,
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

interface WaitingMessage {
  readonly stream: number
  readonly seq: number
  readonly bytes: number
  /** Copies: the carrier may reuse the buffer it handed over. Empty once refused. */
  readonly pieces: readonly Uint8Array[]
  /** Set when the message was refused: the rest of its pieces is dropped, never taken for a new one. */
  readonly refusedFor: MediaRefusalReason | null
}
export type ReassemblyState = ReadonlyMap<string, WaitingMessage>
export const EMPTY_REASSEMBLY: ReassemblyState = new Map()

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
  | { readonly status: 'refused'; readonly reason: MediaRefusalReason }

export interface ReassemblyStep {
  readonly state: ReassemblyState
  readonly outcome: ReassemblyOutcome
}

const without = (state: ReassemblyState, key: string): ReassemblyState =>
  state.has(key) ? new Map([...state].filter(([held]) => held !== key)) : state

const withEntry = (state: ReassemblyState, key: string, entry: WaitingMessage): ReassemblyState =>
  new Map([...state, [key, entry]])

function joined(pieces: readonly Uint8Array[], length: number): Uint8Array {
  const whole = new Uint8Array(length)
  pieces.reduce((at, piece) => {
    whole.set(piece, at)
    return at + piece.byteLength
  }, 0)
  return whole
}

function overLimit(
  state: ReassemblyState,
  message: MediaMessage,
  held: WaitingMessage | null,
  options: ReassemblyOptions,
): MediaRefusalReason | null {
  const size = message.payload.byteLength
  if ((held?.bytes ?? 0) + size > MEDIA_KIND_MAX_BYTES[message.header.kind]) return 'too-large'
  if ((held?.pieces.length ?? 0) + 1 > MEDIA_MAX_PIECES) return 'too-many-pieces'
  const waiting = [...state.values()].reduce((sum, entry) => sum + entry.bytes, 0)
  const full = waiting + size > (options.maxWaitingBytes ?? MEDIA_MAX_WAITING_BYTES)
  return message.header.flags.more && full ? 'too-much-waiting' : null
}

/** Takes one message from the carrier. Never throws, and never reserves memory a peer only claimed. */
export function reassemble(
  state: ReassemblyState,
  bytes: Uint8Array,
  options: ReassemblyOptions,
): ReassemblyStep {
  const decoded = decodeMediaMessage(bytes)
  if (!decoded.ok) {
    const { reason } = decoded
    return {
      state,
      outcome: reason === 'unknown-kind' ? { status: 'skipped' } : { status: 'refused', reason },
    }
  }
  const message = decoded.value
  const { header, payload } = message
  if (!options.accept.includes(header.kind)) {
    return { state, outcome: { status: 'refused', reason: 'unexpected-kind' } }
  }
  const key = `${header.stream}/${header.kind}`
  const previous = state.get(key)
  const held = previous?.seq === header.seq ? previous : null
  const abandonedSeq =
    previous !== undefined && held === null && previous.refusedFor === null ? previous.seq : null
  const others = without(state, key)

  const reason =
    held?.refusedFor ?? overLimit(held === null ? others : state, message, held, options)
  if (reason !== null) {
    const follow = header.flags.more && others.size < MEDIA_MAX_WAITING_MESSAGES
    const { stream, seq } = header
    return {
      state: follow
        ? withEntry(others, key, { stream, seq, bytes: 0, pieces: [], refusedFor: reason })
        : others,
      outcome: { status: 'refused', reason },
    }
  }
  if (!header.flags.more) {
    const whole =
      held === null ? payload : joined([...held.pieces, payload], held.bytes + payload.byteLength)
    return {
      state: others,
      outcome: { status: 'complete', message: { header, payload: whole }, abandonedSeq },
    }
  }
  if (others.size >= MEDIA_MAX_WAITING_MESSAGES) {
    return { state: others, outcome: { status: 'refused', reason: 'too-much-waiting' } }
  }
  return {
    state: withEntry(others, key, {
      stream: header.stream,
      seq: header.seq,
      bytes: (held?.bytes ?? 0) + payload.byteLength,
      pieces: [...(held?.pieces ?? []), new Uint8Array(payload)],
      refusedFor: null,
    }),
    outcome: { status: 'pending', abandonedSeq },
  }
}

/** A closed stream leaves nothing waiting. */
export const forgetStream = (state: ReassemblyState, stream: number): ReassemblyState =>
  new Map([...state].filter(([, entry]) => entry.stream !== stream))
