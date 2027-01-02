import {
  encodeMediaPieces,
  HUB_TO_PAGE_KINDS,
  type MediaKind,
  type MediaMessage,
  MediaReassembler,
} from '@dominevo/types'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  CARRIER_WAITING_MAX_BYTES,
  PIECE_BYTES,
  SOUND_WAITING_MAX_BYTES,
  SOUND_WAITING_MAX_MS,
} from '../limits.js'
import { LinkMeter } from '../link-meter.js'
import { MediaScheduler, type OutgoingPicture, type OutgoingSound } from '../scheduler.js'

let meter: LinkMeter
let scheduler: MediaScheduler
let left: (string | Uint8Array)[]

beforeEach(() => {
  meter = new LinkMeter()
  left = []
  scheduler = new MediaScheduler(meter, {
    now: () => 0,
    send: (message) => {
      left.push(message)
      return true
    },
  })
})

/** Everything handed over so far arrives, and the scheduler goes on until nothing waits. */
function drain(): void {
  while (!scheduler.idle || meter.unconfirmedBytes > 0) {
    meter.confirmed(meter.handedBytes, 0)
    scheduler.pump()
  }
}

/** Fills the carrier, so that what is queued next has to wait for its turn. */
const fill = (): void => {
  while (meter.hasRoom) meter.handed(PIECE_BYTES, 0)
}

function item(stream: number, kind: MediaKind, bytes = 10, first = false): OutgoingPicture {
  return {
    first,
    bytes,
    encode: (next) =>
      encodeMediaPieces(
        { kind, stream, seq: next(), timeMs: 0, epoch: 1, run: 1 },
        new Uint8Array(bytes).fill(stream),
        PIECE_BYTES,
      ),
  }
}

const sound = (stream: number, bytes = 10, durationMs = 20): OutgoingSound => ({
  ...item(stream, 'audio-frame', bytes),
  durationMs,
})

/** What a page makes of it, in the order it is complete. */
function read(): readonly (string | MediaMessage)[] {
  const reader = new MediaReassembler({ accept: HUB_TO_PAGE_KINDS })
  return left.flatMap((message): readonly (string | MediaMessage)[] => {
    if (typeof message === 'string') return [message]
    const outcome = reader.take(message)
    expect(outcome.status).not.toBe('refused')
    return outcome.status === 'complete' ? [outcome.message] : []
  })
}

const names = (): readonly string[] =>
  read().map((message) =>
    typeof message === 'string' ? message : `${message.header.stream} ${message.header.kind}`,
  )

describe('what leaves next', () => {
  it('text, sound, the first picture of a stream that shows nothing, stills, the rest', () => {
    fill()
    const [watching, opening] = [scheduler.openLane(), scheduler.openLane()]
    watching.pictures([item(1, 'video-unit')])
    watching.still(item(1, 'still'))
    opening.pictures([item(2, 'video-unit', 10, true), item(2, 'video-unit')])
    watching.sound(sound(1))
    scheduler.text('text')
    expect(left).toEqual([])
    drain()
    expect(names()).toEqual([
      'text',
      '1 audio-frame',
      '2 video-unit',
      '1 still',
      '1 video-unit',
      '2 video-unit',
    ])
  })

  it('a value that waits leaves after the sound and the pictures of every stream, whenever it was queued', () => {
    fill()
    const [valued, other] = [scheduler.openLane(), scheduler.openLane()]
    valued.value(item(1, 'values'))
    valued.pictures([item(1, 'video-unit')])
    other.pictures([item(2, 'video-unit'), item(2, 'video-unit')])
    other.sound(sound(2))
    valued.sound(sound(1))
    expect(left).toEqual([])
    drain()
    expect(names()).toEqual([
      '1 audio-frame',
      '2 audio-frame',
      '1 video-unit',
      '2 video-unit',
      '2 video-unit',
      '1 values',
    ])
  })

  it('one piece per stream in turn, and a small picture does not wait for a big one', () => {
    fill()
    const [big, small] = [scheduler.openLane(), scheduler.openLane()]
    big.pictures([item(1, 'video-unit', 10 * PIECE_BYTES)])
    small.pictures([item(2, 'video-unit')])
    drain()
    expect(names()).toEqual(['2 video-unit', '1 video-unit'])
    expect(left.findIndex((piece) => typeof piece !== 'string' && piece[19] === 2)).toBe(1)
  })

  it('sound overtakes the pieces of a picture, and each kind is numbered as it leaves', () => {
    const lane = scheduler.openLane()
    lane.pictures([item(1, 'video-unit', 40 * PIECE_BYTES), item(1, 'video-unit')])
    lane.sound(sound(1))
    drain()
    const numbers = read().flatMap((message) =>
      typeof message === 'string' ? [] : [[message.header.kind, message.header.seq]],
    )
    expect(numbers).toEqual([
      ['audio-frame', 2],
      ['video-unit', 1],
      ['video-unit', 3],
    ])
  })
})

describe('a stream with sound', () => {
  it('has its turn for pictures too, though its sound comes before every one of them', () => {
    fill()
    const [heard, silent] = [scheduler.openLane(), scheduler.openLane()]
    heard.pictures([item(1, 'video-unit', 10 * PIECE_BYTES)])
    silent.pictures([item(2, 'video-unit', 40 * PIECE_BYTES)])
    // Each time there is room for the sound and for one piece of a picture.
    for (let round = 0; round < 60; round += 1) {
      heard.sound(sound(1))
      meter.confirmed(meter.handedBytes - CARRIER_WAITING_MAX_BYTES + 2 * PIECE_BYTES, 0)
      scheduler.pump()
    }
    expect(names().filter((name) => name.endsWith('video-unit'))).toEqual([
      '1 video-unit',
      '2 video-unit',
    ])
  })
})

describe('sound that cannot leave', () => {
  it.each([
    { name: 'by its time', bytes: 10, durationMs: 40, most: SOUND_WAITING_MAX_MS / 40 },
    { name: 'by its weight', bytes: 8_000, durationMs: 1, most: SOUND_WAITING_MAX_BYTES / 8_000 },
  ])('is given up from the oldest on, $name', ({ bytes, durationMs, most }) => {
    fill()
    const lane = scheduler.openLane()
    const frames = Array.from({ length: 100 }, () => sound(1, bytes, durationMs))
    const gone = frames.flatMap((frame) => lane.sound(frame))
    const kept = Math.floor(most)
    expect(gone).toEqual(frames.slice(0, 100 - kept))
    drain()
    expect(names()).toHaveLength(kept)
  })
})

describe('sound that is not wanted any more', () => {
  it('does not leave, and the pictures of its stream do', () => {
    fill()
    const lane = scheduler.openLane()
    const waiting = [sound(1), sound(1)]
    for (const frame of waiting) lane.sound(frame)
    lane.pictures([item(1, 'video-unit')])
    expect(lane.dropSound()).toEqual(waiting)
    drain()
    expect(names()).toEqual(['1 video-unit'])
  })
})

describe('what is held back', () => {
  it('no more than the limit is with the carrier, and it goes on as soon as something arrived', () => {
    const lane = scheduler.openLane()
    lane.pictures([item(1, 'video-unit', 40 * PIECE_BYTES)])
    expect(meter.unconfirmedBytes).toBeLessThanOrEqual(CARRIER_WAITING_MAX_BYTES)
    expect(meter.unconfirmedBytes).toBeGreaterThan(CARRIER_WAITING_MAX_BYTES - PIECE_BYTES)
    const before = left.length
    scheduler.pump()
    expect(left).toHaveLength(before)
    meter.confirmed(PIECE_BYTES, 5)
    scheduler.pump()
    expect(left).toHaveLength(before + 1)
  })

  it('a picture given up half way is replaced by the next one, on this stream only', () => {
    const [slow, other] = [scheduler.openLane(), scheduler.openLane()]
    slow.pictures([item(1, 'video-unit', 40 * PIECE_BYTES), item(1, 'video-unit', 20)])
    other.pictures([item(2, 'video-unit', 30)])
    expect(slow.dropPictures(() => false)).toHaveLength(2)
    expect(slow.waitingBytes).toBe(0)
    slow.pictures([item(1, 'video-unit', 25)])
    drain()
    const sizes = read().map((message) =>
      typeof message === 'string' ? message : message.payload.byteLength,
    )
    expect([...sizes].toSorted()).toEqual([25, 30])
  })

  it('a closed stream sends nothing more', () => {
    fill()
    const lane = scheduler.openLane()
    lane.pictures([item(1, 'video-unit')])
    lane.close()
    lane.pictures([item(1, 'video-unit')])
    drain()
    expect(left).toEqual([])
  })
})

describe('filler', () => {
  const message = new Uint8Array(PIECE_BYTES)
  const fillerFor = (pieces: number) => {
    let sent = 0
    return {
      get hasRoom() {
        return sent < pieces
      },
      next: () => {
        sent += 1
        return message
      },
    }
  }

  it('leaves only when nothing else waits, and is not what keeps a connection busy', () => {
    const lane = scheduler.openLane()
    fill()
    lane.pictures([item(1, 'video-unit')])
    scheduler.text('text')
    scheduler.fillWith(fillerFor(2))
    // The carrier is full, and the filler has room of its own: what waits goes before it.
    expect(left[0]).toBe('text')
    expect(left[1]).not.toBe(message)
    expect(left.slice(2)).toEqual([message, message])
    expect(scheduler.idle).toBe(true)
  })

  it('ends when it is taken away', () => {
    scheduler.fillWith(null)
    scheduler.pump()
    expect(left).toEqual([])
    const filler = fillerFor(Infinity)
    let asked = 0
    scheduler.fillWith({
      get hasRoom() {
        asked += 1
        return asked < 4 && filler.hasRoom
      },
      next: filler.next,
    })
    const { length } = left
    scheduler.fillWith(null)
    meter.confirmed(meter.handedBytes, 0)
    scheduler.pump()
    expect(left).toHaveLength(length)
  })
})
