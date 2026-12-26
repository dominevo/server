import { describe, expect, it } from 'vitest'
import { encodeMediaMessage, type MediaHeaderInput } from '../header.js'
import {
  HUB_TO_PAGE_KINDS,
  MEDIA_HEADER_BYTES,
  MEDIA_MAX_PIECES,
  MEDIA_PIECE_MAX_BYTES,
  MEDIA_UNIT_MAX_BYTES,
  PAGE_TO_HUB_KINDS,
} from '../limits.js'
import {
  EMPTY_REASSEMBLY,
  type ReassemblyOutcome,
  type ReassemblyState,
  encodeMediaPieces,
  forgetStream,
  reassemble,
} from '../pieces.js'

const unit = (stream: number, seq: number): MediaHeaderInput => ({
  kind: 'video-unit',
  flags: { keyframe: true },
  seq,
  timeMs: 40,
  epoch: 1,
  run: 1,
  stream,
})
const payloadOf = (length: number, seed = 0): Uint8Array =>
  Uint8Array.from({ length }, (_, at) => (at * 31 + (at >> 8) + seed) & 0xff)

interface Fed {
  readonly state: ReassemblyState
  readonly outcomes: readonly ReassemblyOutcome[]
}
const feed = (
  messages: readonly Uint8Array[],
  from: ReassemblyState = EMPTY_REASSEMBLY,
  options = { accept: HUB_TO_PAGE_KINDS },
): Fed =>
  messages.reduce<Fed>(
    (fed, message) => {
      const step = reassemble(fed.state, message, options)
      return { state: step.state, outcomes: [...fed.outcomes, step.outcome] }
    },
    { state: from, outcomes: [] },
  )
const same = (left: Uint8Array, right: Uint8Array): boolean =>
  left.length === right.length && left.every((byte, at) => byte === right[at])

describe('pieces', () => {
  it('leaves a message that fits in one piece, without the flag', () => {
    const payload = payloadOf(MEDIA_PIECE_MAX_BYTES - MEDIA_HEADER_BYTES)
    const pieces = encodeMediaPieces(unit(1, 1), payload)
    expect(pieces).toHaveLength(1)
    expect(pieces[0]?.[1]).toBe(1)
    expect(encodeMediaPieces(unit(1, 1), payloadOf(payload.length + 1))).toHaveLength(2)
  })

  it('cuts a 4 MiB unit into pieces of at most 60 KB and puts it back', () => {
    const payload = payloadOf(MEDIA_UNIT_MAX_BYTES)
    const pieces = encodeMediaPieces(unit(1, 9), payload)
    expect(pieces).toHaveLength(Math.ceil(MEDIA_UNIT_MAX_BYTES / (60 * 1024 - 20)))
    expect(Math.max(...pieces.map((piece) => piece.byteLength))).toBe(60 * 1024)
    expect(pieces.map((piece) => (piece[1] ?? 0) & 16)).toEqual([
      ...pieces.slice(1).map(() => 16),
      0,
    ])
    const { outcomes, state } = feed(pieces)
    expect(outcomes.slice(0, -1).every((outcome) => outcome.status === 'pending')).toBe(true)
    const last = outcomes.at(-1)
    if (last?.status !== 'complete') throw new Error('the unit did not complete')
    expect(last.message.header).toMatchObject({ seq: 9, flags: { keyframe: true, more: false } })
    expect(same(last.message.payload, payload)).toBe(true)
    expect(state).toEqual(EMPTY_REASSEMBLY)
  })

  it('refuses to cut a unit over 4 MiB, or into more pieces than a reader takes', () => {
    expect(() => encodeMediaPieces(unit(1, 1), new Uint8Array(MEDIA_UNIT_MAX_BYTES + 1))).toThrow(
      RangeError,
    )
    expect(() => encodeMediaPieces(unit(1, 1), payloadOf(MEDIA_MAX_PIECES + 1), 21)).toThrow(
      RangeError,
    )
    expect(() => encodeMediaPieces(unit(1, 1), payloadOf(5), 20)).toThrow(RangeError)
  })

  it('keeps streams apart, and sound of a stream apart from its picture', () => {
    const a = encodeMediaPieces(unit(1, 1), payloadOf(50, 1), 40)
    const b = encodeMediaPieces(unit(2, 1), payloadOf(50, 2), 40)
    const sound = encodeMediaMessage({ ...unit(1, 2), kind: 'audio-frame' }, payloadOf(9, 3))
    const [a0, a1, a2] = a
    const [b0, b1, b2] = b
    if (!a0 || !a1 || !a2 || !b0 || !b1 || !b2) throw new Error('expected three pieces each')
    const { outcomes } = feed([a0, b0, sound, a1, b1, b2, a2])
    const done = outcomes.flatMap((outcome) =>
      outcome.status === 'complete' ? [outcome.message] : [],
    )
    expect(done.map((message) => [message.header.stream, message.header.kind])).toEqual([
      [1, 'audio-frame'],
      [2, 'video-unit'],
      [1, 'video-unit'],
    ])
    expect(done[1]?.payload).toEqual(payloadOf(50, 2))
    expect(done[2]?.payload).toEqual(payloadOf(50, 1))
  })

  it('copies a waiting piece, so a reused receive buffer cannot change it', () => {
    const [first, second] = encodeMediaPieces(unit(1, 1), payloadOf(30), 40)
    if (!first || !second) throw new Error('expected two pieces')
    // A Node buffer: its own `slice` would be a view of the same memory.
    const received = Buffer.from(first)
    const waiting = feed([received])
    received.fill(0)
    const { outcomes } = feed([second], waiting.state)
    expect(outcomes[0]).toMatchObject({ status: 'complete', message: { payload: payloadOf(30) } })
  })

  it('drops an abandoned unit when the next one starts, and says which', () => {
    const [cut] = encodeMediaPieces(unit(1, 5), payloadOf(50), 40)
    if (!cut) throw new Error('expected a piece')
    const { outcomes, state } = feed([cut, encodeMediaMessage(unit(1, 6), payloadOf(3))])
    expect(outcomes[1]).toMatchObject({
      status: 'complete',
      abandonedSeq: 5,
      message: { header: { seq: 6 }, payload: payloadOf(3) },
    })
    expect(state).toEqual(EMPTY_REASSEMBLY)
  })

  it('refuses a unit whose pieces pass the limit, once, and ignores the rest of it', () => {
    const piece = encodeMediaPieces(unit(1, 5), payloadOf(MEDIA_PIECE_MAX_BYTES * 2))[0]
    if (!piece) throw new Error('expected a piece')
    const last = Uint8Array.from(piece)
    last[1] = 1
    const needed = Math.floor(MEDIA_UNIT_MAX_BYTES / (MEDIA_PIECE_MAX_BYTES - MEDIA_HEADER_BYTES))
    const { outcomes, state } = feed([
      ...Array.from({ length: needed + 1 }, () => piece),
      piece,
      last,
      encodeMediaMessage(unit(1, 6), payloadOf(3)),
    ])
    expect(outcomes.slice(needed)).toEqual([
      { status: 'refused', reason: 'too-large' },
      { status: 'refused', reason: 'too-large' },
      { status: 'refused', reason: 'too-large' },
      expect.objectContaining({ status: 'complete', abandonedSeq: null }),
    ])
    expect(state).toEqual(EMPTY_REASSEMBLY)
  })

  it('refuses a unit in too many tiny pieces', () => {
    const [tiny] = encodeMediaPieces(unit(1, 1), payloadOf(2), 21)
    if (!tiny) throw new Error('expected a piece')
    const { outcomes } = feed(Array.from({ length: MEDIA_MAX_PIECES + 1 }, () => tiny))
    expect(outcomes.at(-2)?.status).toBe('pending')
    expect(outcomes.at(-1)).toEqual({ status: 'refused', reason: 'too-many-pieces' })
  })

  it('bounds what all streams together may keep waiting', () => {
    const start = (stream: number): Uint8Array => {
      const [first] = encodeMediaPieces(unit(stream, 1), payloadOf(100), 60)
      if (!first) throw new Error('expected a piece')
      return first
    }
    const options = { accept: HUB_TO_PAGE_KINDS, maxWaitingBytes: 100 }
    const { outcomes, state } = feed([start(1), start(2), start(3)], EMPTY_REASSEMBLY, options)
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['pending', 'pending', 'refused'])
    expect(outcomes[2]).toEqual({ status: 'refused', reason: 'too-much-waiting' })
    const { outcomes: after } = feed([start(3)], forgetStream(state, 1), options)
    expect(after[0]).toEqual({ status: 'refused', reason: 'too-much-waiting' })
    const { outcomes: fresh } = feed([start(3)], forgetStream(forgetStream(state, 1), 3), options)
    expect(fresh[0]?.status).toBe('pending')
  })

  it('takes only the kinds of its direction, and skips a kind from the future', () => {
    const toHub = { accept: PAGE_TO_HUB_KINDS }
    const picture = encodeMediaMessage(unit(1, 1), payloadOf(3))
    const voice = encodeMediaMessage({ ...unit(1, 1), kind: 'voice' }, payloadOf(320))
    const future = Uint8Array.from(picture)
    future[0] = 200
    const { outcomes, state } = feed([picture, voice, future], EMPTY_REASSEMBLY, toHub)
    expect(outcomes.map((outcome) => outcome.status)).toEqual(['refused', 'complete', 'skipped'])
    expect(outcomes[0]).toEqual({ status: 'refused', reason: 'unexpected-kind' })
    expect(state).toEqual(EMPTY_REASSEMBLY)
    expect(feed([voice]).outcomes[0]?.status).toBe('refused')
  })

  it('leaves the state it was given untouched', () => {
    const pieces = encodeMediaPieces(unit(1, 1), payloadOf(90), 40)
    const [first, second] = pieces
    if (!first || !second) throw new Error('expected pieces')
    const one = feed([first]).state
    const before = structuredClone(one)
    feed([second], one)
    expect(one).toEqual(before)
  })
})
