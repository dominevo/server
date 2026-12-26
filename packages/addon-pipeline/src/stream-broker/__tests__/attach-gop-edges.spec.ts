/**
 * The edges of an attach from the current GOP (planning#1368, D1281): attaching from inside the
 * delivery of a packet, a source that was dialed again or went silent, a broker that stops.
 */
import type { BrokerConsumerAttribution, EncodedPacket, StreamSource } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  type GopAttachHandle,
  HELD_GOP_MAX_SILENCE_MS,
} from '../stream-broker/gop-attach/gop-attachment.js'
import { StreamBroker } from '../stream-broker/stream-broker.js'
import {
  cameraPictures,
  indicesOf,
  range,
  RecordingConsumer,
  specLogger,
  UNSTATED,
  UNSTATED_GOP,
} from './fixtures/gop-stream.js'

const VIEWER: BrokerConsumerAttribution = { kind: 'webrtc-browser', label: 'spec' }
const PUSH: StreamSource = { type: 'push', url: '', videoCodec: 'h264' }
const BATTERY: StreamSource = { ...PUSH, allowStall: true }
const PUSH_RTP: StreamSource = { type: 'push-rtp', url: '', videoCodec: 'h264' }
const LAST = 2 * UNSTATED_GOP

const pictures = cameraPictures(UNSTATED, { sliceFiller: 4_000 })

let broker: StreamBroker

/** One picture the way this source delivers it. */
type Send = (index: number, clockMs?: number) => void

const sendPackets: Send = (index) => {
  for (const packet of pictures[index]!.packets) broker.pushVideoRtp(packet)
}

const sendPicture: Send = (index, clockMs = 0) => {
  const picture = pictures[index]!
  const pts = clockMs + index * 40
  const packet: EncodedPacket = {
    type: 'video',
    data: picture.annexB,
    pts,
    dts: pts,
    keyframe: picture.keyframe,
    codec: 'h264',
  }
  broker.pushEncodedPacket(packet)
}

const SOURCES: readonly (readonly [string, StreamSource, Send])[] = [
  ['packets', PUSH_RTP, sendPackets],
  ['whole pictures', PUSH, sendPicture],
]

function sendAll(send: Send, from: number, to: number, clockMs = 0): void {
  for (const index of range(from, to)) send(index, clockMs)
}

/** Past the dial backoff, so a second `start()` really dials. */
async function redial(source: StreamSource): Promise<void> {
  vi.advanceTimersByTime(5_000)
  await broker.start(source)
}

beforeEach(() => {
  vi.useFakeTimers()
  broker = new StreamBroker('104/low', specLogger())
})

afterEach(async () => {
  await broker.stop()
  vi.useRealTimers()
})

describe.each(SOURCES)('attach from inside the delivery of %s', (_name, source, send) => {
  it('gives the newcomer every picture once, in order', async () => {
    await broker.start(source)
    sendAll(send, 0, 5)
    const second = new RecordingConsumer()
    let seen = 0
    broker.attachFromCurrentGop(
      {
        onStart: () => {},
        onUnit: () => {
          seen += 1
          if (seen === 8) broker.attachFromCurrentGop(second, VIEWER)
        },
      },
      VIEWER,
    )
    sendAll(send, 5, UNSTATED_GOP)
    expect(indicesOf(second.units, pictures)).toEqual(range(0, UNSTATED_GOP))
  })

  it('keeps the order for everyone when a consumer lets the next picture in', async () => {
    await broker.start(source)
    sendAll(send, 0, 5)
    const second = new RecordingConsumer()
    const third = new RecordingConsumer()
    let seen = 0
    broker.attachFromCurrentGop(
      {
        onStart: () => {},
        onUnit: () => {
          seen += 1
          if (seen !== 6) return
          send(6)
          broker.attachFromCurrentGop(third, VIEWER)
        },
      },
      VIEWER,
    )
    broker.attachFromCurrentGop(second, VIEWER)
    send(5)
    sendAll(send, 7, UNSTATED_GOP)
    expect(indicesOf(second.units, pictures)).toEqual(range(0, UNSTATED_GOP))
    expect(indicesOf(third.units, pictures)).toEqual(range(0, UNSTATED_GOP))
  })
})

it('attaches from inside a raw packet callback, in the middle of a picture', async () => {
  await broker.start(PUSH_RTP)
  sendAll(sendPackets, 0, 5)
  const consumer = new RecordingConsumer()
  let packets = 0
  broker.onVideoRtp(() => {
    packets += 1
    if (packets === 2) broker.attachFromCurrentGop(consumer, VIEWER)
  }, VIEWER)
  sendAll(sendPackets, 5, UNSTATED_GOP)
  expect(indicesOf(consumer.units, pictures)).toEqual(range(0, UNSTATED_GOP))
})

describe.each(SOURCES)('a source of %s dialed again', (_name, source, send) => {
  it('gives a new consumer nothing of the old connection', async () => {
    await broker.start(source)
    sendAll(send, 0, 5)
    await redial(source)
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    // The new connection starts in the middle of a GOP, on a clock of its own.
    sendAll(send, UNSTATED_GOP - 4, LAST, 1_000_000)
    expect(consumer.starts.map((start) => start.source)).toEqual(['next-keyframe'])
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, LAST))
    expect(consumer.units[1]?.mediaMs).toBe(40)
  })

  it('does not weld new pictures onto the old keyframe', async () => {
    await broker.start(source)
    sendAll(send, 0, 5)
    await redial(source)
    // The ring now holds the old keyframe followed by pictures of the new connection. Its clock is
    // close to the old one: a far jump alone would evict the old pictures.
    sendAll(send, UNSTATED_GOP - 4, UNSTATED_GOP - 2, 3_000)
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    expect(consumer.calls).toEqual([])
    sendAll(send, UNSTATED_GOP - 2, LAST, 3_000)
    expect(consumer.starts.map((start) => start.source)).toEqual(['next-keyframe'])
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, LAST))
  })

  it('has a current GOP again from its first keyframe on', async () => {
    await broker.start(source)
    sendAll(send, 0, 5)
    await redial(source)
    sendAll(send, UNSTATED_GOP, UNSTATED_GOP + 5, 1_000_000)
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    expect(consumer.starts[0]?.source).toBe('current-gop')
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, UNSTATED_GOP + 5))
  })

  it('starts a new run for a consumer already attached', async () => {
    await broker.start(source)
    sendAll(send, 0, 5)
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    await redial(source)
    sendAll(send, UNSTATED_GOP - 4, LAST, 1_000_000)
    expect(consumer.starts.map((start) => start.run)).toEqual([1, 2])
    expect(indicesOf(consumer.units, pictures)).toEqual([
      ...range(0, 5),
      ...range(UNSTATED_GOP, LAST),
    ])
  })
})

describe.each([
  ['packets', PUSH_RTP, sendPackets],
  ['whole pictures', PUSH, sendPicture],
  ['whole pictures, of a camera that may go silent', BATTERY, sendPicture],
] as const)('a source of %s that went silent', (_name, source, send) => {
  it('does not call what it sent before the silence current', async () => {
    await broker.start(source)
    sendAll(send, 0, 5)
    vi.advanceTimersByTime(3_600_000)
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    expect(consumer.calls).toEqual([])
    sendAll(send, UNSTATED_GOP - 4, LAST)
    expect(consumer.starts.map((start) => start.source)).toEqual(['next-keyframe'])
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, LAST))
  })

  it('does not join pictures from before and after the silence', async () => {
    await broker.start(source)
    sendAll(send, 0, 5)
    const attached = new RecordingConsumer()
    broker.attachFromCurrentGop(attached, VIEWER)
    vi.advanceTimersByTime(3_600_000)
    // Awake again, before its first keyframe: the ring now holds both sides of the silence.
    sendAll(send, UNSTATED_GOP - 4, UNSTATED_GOP - 2)
    const late = new RecordingConsumer()
    broker.attachFromCurrentGop(late, VIEWER)
    sendAll(send, UNSTATED_GOP - 2, LAST)
    expect(indicesOf(late.units, pictures)).toEqual(range(UNSTATED_GOP, LAST))
    expect(attached.starts.map((start) => start.run)).toEqual([1, 2])
    expect(indicesOf(attached.units, pictures)).toEqual([
      ...range(0, 5),
      ...range(UNSTATED_GOP, LAST),
    ])
  })

  it('still has a current GOP when only its keyframe is old', async () => {
    await broker.start(source)
    // One picture every five seconds: the keyframe is 20 s old and the GOP is still current.
    for (const index of range(0, 5)) {
      send(index)
      vi.advanceTimersByTime(HELD_GOP_MAX_SILENCE_MS - 3_000)
    }
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    expect(consumer.starts[0]?.source).toBe('current-gop')
    expect(indicesOf(consumer.units, pictures)).toEqual(range(0, 5))
  })
})

describe('a broker that stops', () => {
  it('ends every attach, says so once, and keeps no demand', async () => {
    await broker.start(PUSH_RTP)
    sendAll(sendPackets, 0, 5)
    const reasons: string[] = []
    const onClosed = (reason: string): void => {
      reasons.push(reason)
    }
    const live = broker.attachFromCurrentGop(
      { onStart: () => {}, onUnit: () => {}, onClosed },
      VIEWER,
    )
    await broker.stop()
    expect(live.phase).toBe('closed')
    expect(reasons).toEqual(['the broker stopped'])
    expect(broker.hasLiveDemand()).toBe(false)
  })

  it('refuses a consumer that comes after the stop', async () => {
    await broker.start(PUSH_RTP)
    await broker.stop()
    const onClosed = vi.fn()
    const handle = broker.attachFromCurrentGop(
      { onStart: () => {}, onUnit: () => {}, onClosed },
      VIEWER,
    )
    expect(handle.phase).toBe('closed')
    expect(onClosed.mock.calls).toEqual([['the broker stopped']])
    expect(broker.hasLiveDemand()).toBe(false)
  })

  it.each([
    'before',
    'after',
  ] as const)('tells a consumer that attaches again from onClosed only once (attached %s the stop)', async (when) => {
    await broker.start(PUSH_RTP)
    const reasons: string[] = []
    const phases: string[] = []
    const attach = (): GopAttachHandle =>
      broker.attachFromCurrentGop(
        {
          onStart: () => {},
          onUnit: () => {},
          onClosed: (reason) => {
            reasons.push(reason)
            // Bounded, so that a recursion fails the test and not the process.
            if (reasons.length < 5) phases.push(attach().phase)
          },
        },
        VIEWER,
      )
    if (when === 'before') attach()
    await broker.stop()
    if (when === 'after') attach()
    expect(reasons).toEqual(['the broker stopped'])
    expect(phases).toEqual(['closed'])
    expect(broker.hasLiveDemand()).toBe(false)
  })

  it('says nothing to a consumer that closed by itself', async () => {
    await broker.start(PUSH_RTP)
    const onClosed = vi.fn()
    broker.attachFromCurrentGop({ onStart: () => {}, onUnit: () => {}, onClosed }, VIEWER).close()
    await broker.stop()
    expect(onClosed).not.toHaveBeenCalled()
  })
})
