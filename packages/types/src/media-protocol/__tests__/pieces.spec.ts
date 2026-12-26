import { describe, expect, it } from 'vitest'
import { encodeMediaMessage, type MediaHeaderInput } from '../header.js'
import {
  HUB_TO_PAGE_KINDS,
  MEDIA_HEADER_BYTES,
  MEDIA_KIND_CODES,
  MEDIA_MAX_PIECES,
  MEDIA_MAX_WAITING_BYTES,
  MEDIA_MAX_WAITING_MESSAGES,
  MEDIA_PIECE_MAX_BYTES,
  MEDIA_UNIT_MAX_BYTES,
  MEDIA_WAITING_PIECE_COST,
  type MediaKind,
  PAGE_TO_HUB_KINDS,
} from '../limits.js'
import { MediaReassembler, type ReassemblyOutcome, encodeMediaPieces } from '../pieces.js'

const unit = (stream: number, seq: number, kind: MediaKind = 'video-unit'): MediaHeaderInput => ({
  kind,
  flags: { keyframe: true },
  seq,
  timeMs: 40,
  epoch: 1,
  run: 1,
  stream,
})
const payloadOf = (length: number, seed = 0): Uint8Array =>
  Uint8Array.from({ length }, (_, at) => (at * 31 + (at >> 8) + seed) & 0xff)

interface RawPiece {
  readonly kind?: MediaKind
  readonly stream?: number
  readonly seq: number
  readonly size: number
  readonly more: boolean
  readonly headerLength?: number
  readonly run?: number
  readonly epoch?: number
}
/** Bytes written here, not by the encoder: it refuses to write most of what these specs need. */
function raw({
  kind = 'video-unit',
  stream = 1,
  seq,
  size,
  more,
  headerLength = 20,
  run = 1,
  epoch = 1,
}: RawPiece): Uint8Array {
  const bytes = new Uint8Array(MEDIA_HEADER_BYTES + size).fill(7)
  const view = new DataView(bytes.buffer)
  view.setUint8(0, MEDIA_KIND_CODES[kind])
  view.setUint8(1, more ? 16 : 0)
  view.setUint16(2, headerLength)
  view.setUint32(4, seq)
  view.setUint16(14, epoch)
  view.setUint16(16, run)
  view.setUint16(18, stream)
  return bytes
}

const page = (maxWaitingBytes = MEDIA_MAX_WAITING_BYTES): MediaReassembler =>
  new MediaReassembler({ accept: HUB_TO_PAGE_KINDS, maxWaitingBytes })
const takeAll = (
  messages: readonly Uint8Array[],
  reader: MediaReassembler = page(),
): readonly ReassemblyOutcome[] => messages.map((message) => reader.take(message))
const words = (outcomes: readonly ReassemblyOutcome[]): readonly string[] =>
  outcomes.map((outcome) => (outcome.status === 'refused' ? outcome.reason : outcome.status))
const same = (left: Uint8Array, right: Uint8Array): boolean =>
  left.length === right.length && left.every((byte, at) => byte === right[at])

describe('cutting into pieces', () => {
  it('leaves a message that fits in one piece, without the flag', () => {
    const payload = payloadOf(MEDIA_PIECE_MAX_BYTES - MEDIA_HEADER_BYTES)
    const pieces = encodeMediaPieces(unit(1, 1), payload)
    expect(pieces).toHaveLength(1)
    expect(pieces[0]?.[1]).toBe(1)
    expect(encodeMediaPieces(unit(1, 1), payloadOf(payload.length + 1))).toHaveLength(2)
    expect(() => encodeMediaMessage(unit(1, 1), payloadOf(payload.length + 1))).toThrow(RangeError)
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
    const outcomes = takeAll(pieces)
    expect(outcomes.slice(0, -1).every((outcome) => outcome.status === 'pending')).toBe(true)
    const last = outcomes.at(-1)
    if (last?.status !== 'complete') throw new Error('the unit did not complete')
    expect(last.message.header).toMatchObject({ seq: 9, flags: { keyframe: true, more: false } })
    expect(same(last.message.payload, payload)).toBe(true)
  })

  it('refuses to write what a reader would refuse', () => {
    const cut = (kind: MediaKind, size: number, piece?: number) => () =>
      encodeMediaPieces(unit(1, 1, kind), new Uint8Array(size), piece)
    expect(cut('video-unit', MEDIA_UNIT_MAX_BYTES + 1)).toThrow(RangeError)
    expect(cut('video-unit', MEDIA_MAX_PIECES + 1, 21)).toThrow(RangeError)
    expect(cut('video-unit', 5, 20)).toThrow(RangeError)
    expect(cut('voice', 100, 60)).toThrow(RangeError)
  })
})

describe('putting pieces back together', () => {
  it('keeps streams apart, and sound of a stream apart from its picture', () => {
    const [a0, a1, a2] = encodeMediaPieces(unit(1, 1), payloadOf(50, 1), 40)
    const [b0, b1, b2] = encodeMediaPieces(unit(2, 1), payloadOf(50, 2), 40)
    const sound = encodeMediaMessage(unit(1, 2, 'audio-frame'), payloadOf(9, 3))
    if (!a0 || !a1 || !a2 || !b0 || !b1 || !b2) throw new Error('expected three pieces each')
    const done = takeAll([a0, b0, sound, a1, b1, b2, a2]).flatMap((outcome) =>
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
    const reader = page()
    // A Node buffer: its own `slice` would be a view of the same memory.
    const received = Buffer.from(first)
    reader.take(received)
    received.fill(0)
    expect(reader.take(second)).toMatchObject({
      status: 'complete',
      message: { payload: payloadOf(30) },
    })
  })

  it('drops an abandoned unit when the next one starts, and says which', () => {
    const outcomes = takeAll([
      raw({ seq: 5, size: 20, more: true }),
      encodeMediaMessage(unit(1, 6), payloadOf(3)),
      raw({ seq: 7, size: 1, more: false }),
    ])
    expect(outcomes[1]).toMatchObject({
      status: 'complete',
      abandonedSeq: 5,
      message: { header: { seq: 6 }, payload: payloadOf(3) },
    })
    expect(outcomes[2]).toMatchObject({ status: 'complete', abandonedSeq: null })
  })

  it('takes only the kinds of its direction, and skips a kind from the future', () => {
    const future = raw({ seq: 1, size: 3, more: false })
    future[0] = 200
    const voice = encodeMediaMessage(unit(1, 1, 'voice'), payloadOf(320))
    const hub = new MediaReassembler({ accept: PAGE_TO_HUB_KINDS })
    expect(words(takeAll([raw({ seq: 1, size: 3, more: false }), voice, future], hub))).toEqual([
      'unexpected-kind',
      'complete',
      'skipped',
    ])
    expect(words(takeAll([voice]))).toEqual(['unexpected-kind'])
  })
})

describe('a refused piece refuses the rest of its message', () => {
  const good = { seq: 5, size: 10, more: true }
  const tail = { seq: 5, size: 10, more: false }
  const next = { seq: 6, size: 10, more: false }

  const damaged: readonly (readonly [string, readonly RawPiece[], string])[] = [
    ['an empty first piece', [{ ...good, size: 0 }], 'empty'],
    ['an empty middle piece', [good, { ...good, size: 0 }], 'empty'],
    ['a first piece over the piece size', [{ ...good, size: MEDIA_PIECE_MAX_BYTES }], 'too-large'],
    [
      'a middle piece over the piece size',
      [good, { ...good, size: MEDIA_PIECE_MAX_BYTES }],
      'too-large',
    ],
    [
      'a middle piece with a short header',
      [good, { ...good, headerLength: 19 }],
      'bad-header-length',
    ],
    ['a middle piece cut in its header', [good, { ...good, headerLength: 31 }], 'truncated'],
    ['a kind that never travels in pieces', [{ ...good, kind: 'audio-config' }], 'malformed'],
  ]
  it.each(damaged)('%s', (_, pieces, reason) => {
    const kind = pieces.at(-1)?.kind ?? 'video-unit'
    const outcomes = takeAll([
      ...pieces.map(raw),
      raw({ ...good, kind }),
      raw({ ...tail, kind }),
      raw({ ...next, kind }),
    ])
    expect(words(outcomes).slice(pieces.length - 1)).toEqual([reason, reason, reason, 'complete'])
    expect(outcomes.at(-1)).toMatchObject({ abandonedSeq: null })
  })

  it('also when the next message comes before the last piece', () => {
    const outcomes = takeAll([raw({ ...good, size: 0 }), raw(next), raw({ ...next, seq: 7 })])
    expect(words(outcomes)).toEqual(['empty', 'complete', 'complete'])
  })

  it.each([
    ['run', { run: 2 }],
    ['epoch', { epoch: 2 }],
  ])('a piece of another %s', (_, other) => {
    const first = takeAll([raw(good), raw({ ...good, ...other }), raw(tail), raw(next)])
    expect(words(first)).toEqual(['pending', 'malformed', 'malformed', 'complete'])
    expect(words(takeAll([raw(good), raw({ ...tail, ...other }), raw(next)]))).toEqual([
      'pending',
      'malformed',
      'complete',
    ])
  })

  it('a newer message ends an unfinished one: its late pieces are out of order', () => {
    const outcomes = takeAll([
      raw(good),
      raw(next),
      raw(tail),
      raw(good),
      raw({ ...good, seq: 7 }),
      raw(tail),
      raw({ ...tail, seq: 7 }),
      raw(tail),
      raw({ ...next, seq: 8 }),
    ])
    expect(words(outcomes)).toEqual([
      'pending',
      'complete',
      'out-of-order',
      'out-of-order',
      'pending',
      'out-of-order',
      'complete',
      'out-of-order',
      'complete',
    ])
    expect(outcomes[6]).toMatchObject({ message: { payload: new Uint8Array(20).fill(7) } })
  })

  it('a newer message ends a refused one too, and numbers go round', () => {
    const last = 0xffff_ffff
    const outcomes = takeAll([
      raw({ ...good, seq: last, size: 0 }),
      raw({ ...next, seq: 0 }),
      raw({ ...tail, seq: last }),
    ])
    expect(words(outcomes)).toEqual(['empty', 'complete', 'out-of-order'])
  })

  it('names a message that names no stream, kind and number', () => {
    const noStream = raw({ ...good, stream: 0 })
    expect(words(takeAll([raw(good).subarray(0, 19), noStream]))).toEqual([
      'unreadable',
      'unreadable',
    ])
  })

  it('a unit whose pieces pass its limit', () => {
    const size = MEDIA_PIECE_MAX_BYTES - MEDIA_HEADER_BYTES
    const fitting = Math.floor(MEDIA_UNIT_MAX_BYTES / size)
    const outcomes = takeAll([
      ...Array.from({ length: fitting + 2 }, () => raw({ ...good, size })),
      raw(tail),
      raw(next),
    ])
    expect(words(outcomes).slice(fitting - 1)).toEqual([
      'pending',
      'too-large',
      'too-large',
      'too-large',
      'complete',
    ])
  })

  it('a unit in more pieces than the limit', () => {
    const outcomes = takeAll([
      ...Array.from({ length: MEDIA_MAX_PIECES + 1 }, () => raw({ ...good, size: 1 })),
      raw(tail),
    ])
    expect(words(outcomes).slice(-3)).toEqual(['pending', 'too-many-pieces', 'too-many-pieces'])
  })
})

describe('what may wait', () => {
  const start = (stream: number, size = 40): Uint8Array => raw({ stream, seq: 1, size, more: true })
  const end = (stream: number): Uint8Array => raw({ stream, seq: 1, size: 40, more: false })

  it('counts every piece at its fixed cost, over all streams', () => {
    const reader = page(2 * (1 + MEDIA_WAITING_PIECE_COST))
    expect(words(takeAll([start(1, 1), start(1, 1), start(2, 1)], reader))).toEqual([
      'pending',
      'pending',
      'too-much-waiting',
    ])
  })

  it('gives the room back when a message completes, is replaced, refused or forgotten', () => {
    const reader = page(40 + MEDIA_WAITING_PIECE_COST)
    const free = (stream: number): void => {
      expect(reader.take(start(stream)).status).toBe('pending')
      reader.forget(stream)
    }
    expect(words(takeAll([start(1), end(1)], reader))).toEqual(['pending', 'complete'])
    free(11)
    takeAll([start(2), raw({ stream: 2, seq: 2, size: 5, more: false })], reader)
    free(12)
    takeAll([start(3), start(3, 0)], reader)
    free(13)
    expect(words(takeAll([end(3)], reader))).toEqual(['empty'])
    free(14)
  })

  it('has room again after `too-much-waiting`: only that message is lost', () => {
    const reader = page(40 + MEDIA_WAITING_PIECE_COST)
    const outcomes = takeAll([start(1), start(2), end(1), end(2), start(3)], reader)
    expect(words(outcomes)).toEqual([
      'pending',
      'too-much-waiting',
      'complete',
      'too-much-waiting',
      'pending',
    ])
  })

  it('skips what is still on the way of a forgotten stream, and only of that one', () => {
    const reader = page(40 + MEDIA_WAITING_PIECE_COST)
    reader.take(start(9))
    reader.forget(9)
    const whole = raw({ stream: 9, seq: 2, size: 5, more: false })
    expect(words(takeAll([start(9), end(9), whole, start(9, 0)], reader))).toEqual([
      'skipped',
      'skipped',
      'skipped',
      'skipped',
    ])
    reader.forget(0xffff)
    expect(words(takeAll([start(0xffff), start(8), end(8), start(10)], reader))).toEqual([
      'skipped',
      'pending',
      'complete',
      'pending',
    ])
  })

  it(`follows ${MEDIA_MAX_WAITING_MESSAGES} unfinished messages; one more ends the connection's use`, () => {
    const reader = page()
    const all = Array.from({ length: MEDIA_MAX_WAITING_MESSAGES }, (_, at) => at + 1)
    expect(
      new Set(
        words(
          takeAll(
            all.map((stream) => start(stream)),
            reader,
          ),
        ),
      ),
    ).toEqual(new Set(['pending']))
    expect(words(takeAll([end(7), start(7)], reader))).toEqual(['complete', 'pending'])
    const over = MEDIA_MAX_WAITING_MESSAGES + 1
    expect(words(takeAll([start(over), end(over), end(8)], reader))).toEqual([
      'overrun',
      'overrun',
      'overrun',
    ])
  })

  it('bounds the refused messages it remembers in the same way', () => {
    const reader = page()
    const all = Array.from({ length: MEDIA_MAX_WAITING_MESSAGES }, (_, at) => start(at + 1, 0))
    expect(new Set(words(takeAll(all, reader)))).toEqual(new Set(['empty']))
    const over = MEDIA_MAX_WAITING_MESSAGES + 1
    expect(words(takeAll([start(over, 0), end(over)], reader))).toEqual(['overrun', 'overrun'])
  })
})
