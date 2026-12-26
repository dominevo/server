/**
 * A consumer attaches from the GOP the broker already holds (planning#1368, D1281).
 *
 * Everything here runs on the REAL `StreamBroker` with its real packet ring, fed the packets of
 * real encoder output. The consumer's units are compared byte for byte with the pictures the
 * encoder wrote, so a hole, a repeat or a half picture at the join has no way to pass.
 */
import type { BrokerConsumerAttribution, EncodedPacket, StreamSource } from '@dominevo/types'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StreamBroker } from '../stream-broker/stream-broker.js'
import {
  type CameraPicture,
  cameraPictures,
  indicesOf,
  range,
  RecordingConsumer,
  REORDERED,
  specLogger,
  UNSTATED,
  UNSTATED_GOP,
} from './fixtures/gop-stream.js'

const RTP_SOURCE: StreamSource = { type: 'push-rtp', url: '', videoCodec: 'h264' }
const VIEWER: BrokerConsumerAttribution = { kind: 'webrtc-browser', label: 'spec' }
const DEVICE_ID = 104

const pictures = cameraPictures(UNSTATED, { sliceFiller: 4_000 })

let broker: StreamBroker
let logger: ReturnType<typeof specLogger>

function send(from: readonly CameraPicture[], target: StreamBroker = broker): void {
  for (const picture of from) for (const packet of picture.packets) target.pushVideoRtp(packet)
}

function sendPackets(packets: readonly Buffer[]): void {
  for (const packet of packets) broker.pushVideoRtp(packet)
}

function logged(message: string): readonly unknown[] {
  return vi
    .mocked(logger.info)
    .mock.calls.filter((call) => call[0] === message)
    .map((call) => call[1])
}

/** Past the dial backoff, so a second `start()` really dials. */
async function redial(source: StreamSource = RTP_SOURCE): Promise<void> {
  vi.advanceTimersByTime(5_000)
  await broker.start(source)
}

beforeEach(async () => {
  vi.useFakeTimers()
  logger = specLogger()
  broker = new StreamBroker(`${DEVICE_ID}/low`, logger)
  await broker.start(RTP_SOURCE)
})

afterEach(async () => {
  await broker.stop()
  vi.useRealTimers()
})

describe('the fixture', () => {
  it('has pictures of several packets and a keyframe every GOP', () => {
    expect(pictures.every((picture) => picture.packets.length >= 3)).toBe(true)
    expect(pictures.flatMap((p, i) => (p.keyframe ? [i] : [])).slice(0, 3)).toEqual([
      0,
      UNSTATED_GOP,
      2 * UNSTATED_GOP,
    ])
  })
})

describe('attach in the middle of a GOP', () => {
  it('starts at the keyframe of the current GOP, then every picture once, then live', () => {
    const attachAt = UNSTATED_GOP + 5
    const half = pictures[attachAt]!
    send(pictures.slice(0, attachAt))
    sendPackets(half.packets.slice(0, 2))

    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    // The burst is handed over by the attach itself; the half picture is not in it.
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, attachAt))
    expect(consumer.units.every((unit) => unit.burst)).toBe(true)

    sendPackets(half.packets.slice(2))
    send(pictures.slice(attachAt + 1))
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, pictures.length))
    expect(consumer.units[0]?.keyframe).toBe(true)
    expect(consumer.units.slice(5).some((unit) => unit.burst)).toBe(false)
    expect(consumer.units.map((unit) => Math.round(unit.mediaMs))).toEqual(
      range(0, pictures.length - UNSTATED_GOP).map((i) => i * 40),
    )
  })

  it('says what it is before the first picture and what it cost after the burst', () => {
    send(pictures.slice(0, UNSTATED_GOP + 5))
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)

    expect(consumer.calls).toEqual(['start', ...Array<string>(5).fill('unit'), 'attached'])
    expect(consumer.starts[0]).toEqual({
      run: 1,
      source: 'current-gop',
      codec: 'h264',
      reordering: 'none',
      reorderingBasis: 'pictures',
      parameterSets: 'in-band',
    })
    expect(consumer.reports[0]).toMatchObject({
      requestedMs: 0,
      burstUnits: 5,
      burstBytes: consumer.units.reduce((sum, unit) => sum + unit.data.length, 0),
      burstMs: 160,
      skippedUnits: 0,
    })
    expect(logged('gop attach live-edge')).toEqual([
      expect.objectContaining({
        tags: { deviceId: DEVICE_ID },
        meta: expect.objectContaining({ source: 'current-gop', burstUnits: 5, burstMs: 160 }),
      }),
    ])
  })

  it('asks for no history: a prebuffer of several GOPs changes nothing', () => {
    broker.setPrebuffer({ enabled: true, seconds: 10 })
    send(pictures.slice(0, 2 * UNSTATED_GOP + 3))
    expect(broker.getRtpPreRollBuffer(10_000).length).toBeGreaterThan(
      broker.getRtpPreBuffer().length,
    )
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    expect(indicesOf(consumer.units, pictures)).toEqual(
      range(2 * UNSTATED_GOP, 2 * UNSTATED_GOP + 3),
    )
  })

  it('hands over the first picture of a 2.5 MB burst within 20 ms', () => {
    const heavy = cameraPictures(UNSTATED, { sliceFiller: 210_000 })
    send(heavy.slice(0, UNSTATED_GOP))
    // Fake timers freeze `performance.now` too, and a frozen clock measures 0.
    vi.useRealTimers()
    const waits = range(0, 5).map(() => {
      const startedAt = performance.now()
      let firstAt = Number.POSITIVE_INFINITY
      let bytes = 0
      broker
        .attachFromCurrentGop(
          {
            onStart: () => {},
            onUnit: (unit) => {
              firstAt = Math.min(firstAt, performance.now())
              bytes += unit.data.length
            },
          },
          VIEWER,
        )
        .close()
      expect(bytes).toBeGreaterThan(2_500_000)
      return firstAt - startedAt
    })
    // The best of five: the number is the code's cost, not what else this machine is doing.
    expect(Math.min(...waits)).toBeGreaterThan(0)
    expect(Math.min(...waits)).toBeLessThan(20)
  })
})

describe('attach while the keyframe itself is arriving', () => {
  it('finishes that keyframe from the live packets and starts there', () => {
    const keyframe = pictures[UNSTATED_GOP]!
    send(pictures.slice(0, UNSTATED_GOP))
    sendPackets(keyframe.packets.slice(0, 2))
    const consumer = new RecordingConsumer()
    const handle = broker.attachFromCurrentGop(consumer, VIEWER)
    expect(consumer.calls).toEqual([])
    expect(handle.phase).toBe('waiting-keyframe')

    sendPackets(keyframe.packets.slice(2))
    send(pictures.slice(UNSTATED_GOP + 1))
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, pictures.length))
    expect(consumer.starts[0]?.source).toBe('current-gop')
    expect(consumer.reports[0]?.burstUnits).toBe(0)
  })
})

describe('live packets that arrive during the burst', () => {
  it.each(['onStart', 'onUnit'] as const)('keep their place when %s lets them in', (at) => {
    const attachAt = UNSTATED_GOP + 4
    send(pictures.slice(0, attachAt))
    const consumer = new RecordingConsumer()
    let opened = false
    const letIn = (): void => {
      if (opened) return
      opened = true
      send(pictures.slice(attachAt))
    }
    broker.attachFromCurrentGop(
      {
        onStart: (start) => {
          consumer.onStart(start)
          if (at === 'onStart') letIn()
        },
        onUnit: (unit) => {
          // Before it records this unit: a nested call would record the later ones first.
          if (at === 'onUnit') letIn()
          consumer.onUnit(unit)
        },
      },
      VIEWER,
    )
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, pictures.length))
  })
})

describe('a slow consumer', () => {
  it('keeps units that stay intact after the ring recycled its packets', async () => {
    send(pictures.slice(0, UNSTATED_GOP + 5))
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    send(pictures.slice(UNSTATED_GOP + 5))
    // Many GOPs later, past the slab quarantine, it looks at the first unit it was given.
    for (let round = 0; round < 40; round++) {
      vi.advanceTimersByTime(1_000)
      send(pictures)
    }
    expect(indicesOf(consumer.units.slice(0, pictures.length - UNSTATED_GOP), pictures)).toEqual(
      range(UNSTATED_GOP, pictures.length),
    )
  })

  it('that throws loses its own call and nobody else’s', () => {
    send(pictures.slice(0, UNSTATED_GOP + 5))
    const healthy = new RecordingConsumer()
    const packets: Buffer[] = []
    broker.attachFromCurrentGop(
      {
        onStart: () => {},
        onUnit: () => {
          throw new Error('consumer broke')
        },
      },
      VIEWER,
    )
    broker.attachFromCurrentGop(healthy, VIEWER)
    broker.onVideoRtp((packet) => packets.push(packet), VIEWER)
    send(pictures.slice(UNSTATED_GOP + 5))
    expect(indicesOf(healthy.units, pictures)).toEqual(range(UNSTATED_GOP, pictures.length))
    expect(packets.length).toBe(
      pictures.slice(UNSTATED_GOP + 5).reduce((sum, picture) => sum + picture.packets.length, 0),
    )
    const warnings = vi
      .mocked(logger.warn)
      .mock.calls.filter((call) => String(call[0]).startsWith('gop attach'))
    expect(warnings).toEqual([
      [expect.any(String), expect.objectContaining({ tags: { deviceId: DEVICE_ID } })],
    ])
  })
})

describe('nothing held', () => {
  it('waits for the next keyframe and says so', () => {
    const consumer = new RecordingConsumer()
    const handle = broker.attachFromCurrentGop(consumer, VIEWER)
    expect(handle.phase).toBe('waiting-keyframe')
    expect(logged('gop attach waits for the next keyframe')).toEqual([
      expect.objectContaining({
        tags: { deviceId: DEVICE_ID },
        meta: expect.objectContaining({ reason: 'nothing held' }),
      }),
    ])

    // The camera is in the middle of a GOP: seven pictures without a keyframe.
    send(pictures.slice(5))
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, pictures.length))
    expect(consumer.reports).toEqual([
      expect.objectContaining({
        source: 'next-keyframe',
        burstUnits: 0,
        burstBytes: 0,
        burstMs: 0,
        skippedUnits: 7,
      }),
    ])
  })

  it('does not start on a keyframe joined halfway', () => {
    const reordered = cameraPictures(REORDERED)
    const nextKeyframe = reordered.findIndex((picture, i) => i > 0 && picture.keyframe)
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    // The parameter sets and the first of three slices are lost.
    const keyframe = reordered[0]!
    sendPackets(keyframe.packets.slice(-1))
    send(reordered.slice(1))
    expect(indicesOf(consumer.units, reordered)[0]).toBe(nextKeyframe)
  })

  it('holds the first two pictures, and no more, to learn that nothing is reordered', () => {
    const consumer = new RecordingConsumer()
    const handle = broker.attachFromCurrentGop(consumer, VIEWER)
    send(pictures.slice(0, 1))
    expect(handle.phase).toBe('holding')
    expect(consumer.units).toHaveLength(0)
    send(pictures.slice(1, 2))
    expect(handle.phase).toBe('live')
    expect(indicesOf(consumer.units, pictures)).toEqual([0, 1])
  })
})

describe('a stream that reorders its pictures', () => {
  it('is named before the first unit leaves', () => {
    const reordered = cameraPictures(REORDERED)
    send(reordered.slice(0, 5))
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    expect(consumer.calls[0]).toBe('start')
    expect(consumer.starts[0]).toMatchObject({ reordering: 'reordered', source: 'current-gop' })
    expect(indicesOf(consumer.units, reordered)).toEqual(range(0, 5))
  })

  it('is given nothing more when it refuses the stream', () => {
    send(cameraPictures(REORDERED).slice(0, 5))
    const units = vi.fn()
    const attached = vi.fn()
    const handle = broker.attachFromCurrentGop(
      { onStart: (_start, own) => own.close(), onUnit: units, onAttached: attached },
      VIEWER,
    )
    expect(units).not.toHaveBeenCalled()
    expect(attached).not.toHaveBeenCalled()
    expect(handle.phase).toBe('closed')
    expect(broker.hasLiveDemand()).toBe(false)
    expect(logged('gop attach closed with work undone')).toEqual([
      expect.objectContaining({ meta: expect.objectContaining({ droppedUnits: 5 }) }),
    ])
  })
})

describe('the source restarts', () => {
  it('while pictures are held: they are dropped, and the run starts at a new keyframe', async () => {
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    send(pictures.slice(0, 1))
    sendPackets(pictures[1]!.packets.slice(0, 2))
    await redial()
    // The new connection begins in the middle of a GOP.
    send(pictures.slice(UNSTATED_GOP - 2))
    expect(consumer.starts).toHaveLength(1)
    expect(consumer.starts[0]).toMatchObject({ run: 1, source: 'next-keyframe' })
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, pictures.length))
  })

  it('while live: a new run is announced, on its own clock, with no half picture', async () => {
    send(pictures.slice(0, 3))
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    sendPackets(pictures[3]!.packets.slice(0, 2))
    await redial()
    send(pictures.slice(UNSTATED_GOP, UNSTATED_GOP + 3))
    expect(consumer.starts.map((start) => start.run)).toEqual([1, 2])
    expect(indicesOf(consumer.units, pictures)).toEqual([
      ...range(0, 3),
      ...range(UNSTATED_GOP, UNSTATED_GOP + 3),
    ])
    expect(consumer.units.slice(3).map((unit) => Math.round(unit.mediaMs))).toEqual([0, 40, 80])
    expect(consumer.calls.slice(5)).toEqual(['start', 'unit', 'unit', 'attached', 'unit'])
  })
})

describe('every other consumer', () => {
  /** What the consumers of one broker are handed, whole. */
  interface Observed {
    readonly rtp: Buffer[]
    readonly encoded: EncodedPacket[]
    readonly ring: readonly Buffer[]
    readonly preRoll: readonly Buffer[]
  }

  async function run(attach: boolean): Promise<Observed> {
    const target = new StreamBroker(`${DEVICE_ID}/low`, specLogger())
    await target.start(RTP_SOURCE)
    target.setPrebuffer({ enabled: true, seconds: 10 })
    const rtp: Buffer[] = []
    const encoded: EncodedPacket[] = []
    target.onVideoRtp((packet) => rtp.push(Buffer.from(packet)), VIEWER)
    target.onEncodedData((packet) => encoded.push(packet), VIEWER)
    send(pictures.slice(0, 5), target)
    const handle = attach ? target.attachFromCurrentGop(new RecordingConsumer(), VIEWER) : null
    send(pictures.slice(5, 20), target)
    handle?.close()
    send(pictures.slice(20), target)
    const observed = {
      rtp,
      encoded,
      ring: target.getRtpPreBuffer().map((packet) => Buffer.from(packet)),
      preRoll: target.getRtpPreRollBuffer(10_000).map((packet) => Buffer.from(packet)),
    }
    await target.stop()
    return observed
  }

  it('is handed the same bytes with and without an attach beside it', async () => {
    const alone = await run(false)
    const beside = await run(true)
    expect(alone.rtp.length).toBeGreaterThan(100)
    expect(alone.preRoll.length).toBeGreaterThan(alone.ring.length)
    expect(beside).toEqual(alone)
  })

  it('does not see the Annex-B plane or the audio decode switched on by an attach', () => {
    broker.attachFromCurrentGop(new RecordingConsumer(), VIEWER)
    send(pictures)
    expect(logged('annex-b plane armed at a keyframe access unit')).toEqual([])
  })
})

describe('demand', () => {
  it('counts the attach as one viewer of the stream until it is closed', () => {
    expect(broker.hasLiveDemand()).toBe(false)
    const handle = broker.attachFromCurrentGop(new RecordingConsumer(), VIEWER)
    expect(broker.hasLiveDemand()).toBe(true)
    expect(broker.listClients().encoded.map((client) => client.attribution.kind)).toEqual([
      'webrtc-browser',
    ])
    handle.close()
    handle.close()
    expect(broker.hasLiveDemand()).toBe(false)
  })
})

describe('a source that delivers whole pictures', () => {
  function packetOf(picture: CameraPicture, index: number): EncodedPacket {
    return {
      type: 'video',
      data: picture.annexB,
      pts: index * 40,
      dts: index * 40,
      keyframe: picture.keyframe,
      codec: 'h264',
    }
  }

  beforeEach(async () => {
    await broker.stop()
    broker = new StreamBroker(`${DEVICE_ID}/low`, logger)
    await broker.start({ type: 'push', url: '', videoCodec: 'h264' })
  })

  it('attaches from its own ring in the same way', () => {
    const packets = pictures.map(packetOf)
    for (const packet of packets.slice(0, UNSTATED_GOP + 5)) broker.pushEncodedPacket(packet)
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    expect(consumer.reports[0]).toMatchObject({ source: 'current-gop', burstUnits: 5 })
    for (const packet of packets.slice(UNSTATED_GOP + 5)) broker.pushEncodedPacket(packet)
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, pictures.length))
  })

  it('never hands over a placeholder, nor the GOP from before it', () => {
    const packets = pictures.map(packetOf)
    for (const packet of packets.slice(0, 3)) broker.pushEncodedPacket(packet)
    broker.pushEncodedPacket({ ...packets[0]!, isPlaceholder: true })
    const consumer = new RecordingConsumer()
    broker.attachFromCurrentGop(consumer, VIEWER)
    broker.pushEncodedPacket({ ...packets[0]!, isPlaceholder: true })
    for (const packet of packets.slice(UNSTATED_GOP)) broker.pushEncodedPacket(packet)
    expect(indicesOf(consumer.units, pictures)).toEqual(range(UNSTATED_GOP, pictures.length))
    expect(consumer.starts[0]?.source).toBe('next-keyframe')
  })
})
