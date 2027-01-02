/**
 * The values a live stream is given are sent beside its pictures (D1354, planning#1769): which
 * kinds, how often, how big, and what is held while nobody is given them.
 */
import {
  EventCategory,
  type MediaValuesReach,
  readStreamValues,
  type StreamValues as SaidValues,
} from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { specLogger } from '../../__tests__/fixtures/gop-stream.js'
import {
  BOXES_HOLD_MS,
  MOTION_HOLD_MS,
  VALUES_SEND_EVERY_MS,
  VALUES_SEND_MAX_BYTES,
} from '../limits.js'
import { busValueSources } from '../stream-values.js'
import { emptyRecordings as recorded } from './fixtures/empty-recordings.js'
import type { ReceivedMedia } from './fixtures/page-model.js'
import { HOME, openLive, SessionRig } from './fixtures/session-rig.js'
import { LOW, SyntheticCamera } from './fixtures/synthetic-camera.js'
import { detectionOf, TrackedFrameBus } from './fixtures/tracked-frame-bus.js'

const reachOf = (...cameras: readonly number[]): MediaValuesReach => ({ events: new Set(cameras) })

interface Sent {
  readonly message: ReceivedMedia
  readonly said: SaidValues
}

function watching(options: { readonly recorded?: typeof recorded } = {}) {
  const source = new TrackedFrameBus()
  const logger = specLogger()
  const sources = busValueSources({ eventBus: source.bus, logger })
  const rig = new SessionRig('web-socket', HOME, {
    values: sources,
    valueReach: reachOf(104, 105),
    ...options,
  })
  const messages = (stream: number): readonly ReceivedMedia[] =>
    rig.page.media.filter(({ header }) => header.kind === 'values' && header.stream === stream)
  const sent = (stream: number): readonly Sent[] =>
    messages(stream).map((message) => ({
      message,
      said: readStreamValues(new TextDecoder().decode(message.payload)) ?? {},
    }))
  async function open(stream: number, camera: number, values?: readonly string[]): Promise<void> {
    rig.cameras.set(camera, new SyntheticCamera(rig.clock, LOW, 5))
    rig.page.say({
      ...openLive(stream, camera),
      ...(values === undefined ? {} : { values: [...values] }),
    })
    await rig.run(400)
  }
  const held = (category: EventCategory): number => source.heldFor(category)
  return { rig, source, sent, messages, open, held }
}

/** The newest picture the page has of a stream. */
const newestPicture = (rig: SessionRig, stream: number): number =>
  Math.max(...rig.page.units(stream).map(({ header }) => header.timeMs))

describe('the values a stream is given are sent', () => {
  it('boxes leave as a message of values on the run of the pictures, at the time of their picture, in parts of it', async () => {
    const { rig, source, sent, open } = watching()
    await open(1, 104, ['boxes'])

    source.tracked(104, {
      capturedAt: rig.clock.wallNow() - 100,
      detections: [detectionOf('t1', 0.9), detectionOf('t2', 0.95, { x: 600, y: 350 })],
    })
    await rig.run(50)

    const [{ message, said }] = [sent(1)[0]!]
    expect(sent(1)).toHaveLength(1)
    expect(message.header).toMatchObject({
      kind: 'values',
      stream: 1,
      run: rig.said('run')[0]?.run,
    })
    const newest = newestPicture(rig, 1)
    expect(message.header.timeMs).toBeLessThanOrEqual(newest)
    expect(message.header.timeMs).toBeGreaterThan(newest - 350)
    expect(said).toEqual({
      boxes: {
        holdMs: BOXES_HOLD_MS,
        // Highest score first; what lies outside the picture is cut off.
        items: [
          { ...boxOf('t2', 0.95), box: [0.9375, 0.9722, 0.0625, 0.0278] },
          { ...boxOf('t1', 0.9), box: [0.1, 0.2, 0.1, 0.1] },
        ],
        more: 0,
      },
    })
  })

  it('a message leaves 250 ms after the last one at the earliest, however often the camera is tracked', async () => {
    const { rig, source, sent, open } = watching()
    await open(1, 104, ['boxes'])

    for (let frame = 0; frame < 60; frame += 1) {
      source.tracked(104, { capturedAt: rig.clock.wallNow() - 100 })
      await rig.run(50)
    }

    const at = sent(1).map(({ message }) => message.at)
    const apart = at.slice(1).map((time, index) => time - (at[index] ?? 0))
    // As they arrive at the page, on a path that takes the same time for each.
    expect(Math.min(...apart)).toBeGreaterThan(VALUES_SEND_EVERY_MS - 1)
    // Three seconds: no more than twelve after the first, and not far fewer.
    expect(at.length).toBeGreaterThanOrEqual(10)
    expect(at.length).toBeLessThanOrEqual(13)
  })

  it('the newest state replaces the one that waits: what was overtaken is never sent', async () => {
    const { rig, source, sent, open } = watching()
    await open(1, 104, ['boxes'])
    const tracked = (id: string): void =>
      source.tracked(104, {
        capturedAt: rig.clock.wallNow() - 100,
        detections: [detectionOf(id, 0.9)],
      })

    tracked('first')
    await rig.run(20)
    for (const id of ['second', 'third', 'newest']) {
      tracked(id)
      await rig.run(40)
    }
    await rig.run(VALUES_SEND_EVERY_MS)

    const ids = sent(1).map(({ said }) => said.boxes?.items.map(({ id }) => id))
    expect(ids).toEqual([['first'], ['newest']])
  })

  it('a message is 4 KB at most: the boxes with the lowest scores are left out whole and counted', async () => {
    const { rig, source, sent, open } = watching()
    await open(1, 104, ['boxes'])
    const detections = Array.from({ length: 60 }, (_, index) =>
      detectionOf(`track-${'x'.repeat(60)}-${index}`, (index + 1) / 100),
    )

    source.tracked(104, { capturedAt: rig.clock.wallNow() - 100, detections })
    await rig.run(50)

    const [{ message, said }] = [sent(1)[0]!]
    expect(message.payload.byteLength).toBeLessThanOrEqual(VALUES_SEND_MAX_BYTES)
    const { items = [], more = 0 } = said.boxes ?? {}
    expect(items.length).toBeGreaterThan(10)
    expect(more).toBeGreaterThan(0)
    expect(items.length + more).toBe(60)
    // Those that are left are the best, best first.
    expect(items.map(({ score }) => score)).toEqual(
      Array.from({ length: items.length }, (_, index) => (60 - index) / 100),
    )
    // One more box would not have fitted.
    expect(message.payload.byteLength).toBeGreaterThan(VALUES_SEND_MAX_BYTES - 200)
  })

  it('motion is said in parts of its picture at the time of that picture, and a level from the newest picture on for one window', async () => {
    const { rig, source, sent, open } = watching()
    await open(1, 104, ['motion', 'audioLevel'])

    source.motion(104, {
      capturedAt: rig.clock.wallNow() - 100,
      regions: [
        { bbox: { x: 0, y: 0, w: 64, h: 36 }, pixelCount: 10, intensity: 1 },
        { bbox: { x: 320, y: 180, w: 320, h: 180 }, pixelCount: 90, intensity: 1 },
      ],
    })
    await rig.run(VALUES_SEND_EVERY_MS + 50)
    const newest = newestPicture(rig, 1)
    source.sound(104, { startMs: 4_000, endMs: 5_000, level: { rms: 0.1, dbfs: -41.52 } })
    // A window without a level is no news.
    source.sound(104, { level: undefined })
    await rig.run(VALUES_SEND_EVERY_MS + 50)

    const [motion, level] = sent(1)
    expect(sent(1)).toHaveLength(2)
    expect(motion?.said).toEqual({
      motion: {
        holdMs: MOTION_HOLD_MS,
        on: true,
        passed: [
          [0.5, 0.5, 0.5, 0.5],
          [0, 0, 0.1, 0.1],
        ],
        more: 0,
      },
    })
    expect(motion?.message.header.timeMs).toBeLessThan(newest)
    const fromMs = level?.message.header.timeMs ?? -1
    expect(fromMs).toBe(newest)
    expect(level?.said).toEqual({
      audioLevel: { fromMs, toMs: fromMs + 1_000, dbfs: -41.5, heard: false },
    })
  })

  it('kinds placed at the same time share a message, and the others follow in turn', async () => {
    const { rig, source, sent, open } = watching()
    await open(1, 104, ['boxes', 'motion', 'audioLevel'])
    const capturedAt = rig.clock.wallNow() - 100

    source.sound(104)
    await rig.run(20)
    // While the level leaves: boxes and motion of one picture, and a newer level.
    source.tracked(104, { capturedAt })
    source.motion(104, { capturedAt })
    await rig.run(100)
    source.sound(104)
    await rig.run(3 * VALUES_SEND_EVERY_MS)

    expect(sent(1).map(({ said }) => Object.keys(said))).toEqual([
      ['audioLevel'],
      ['boxes', 'motion'],
      ['audioLevel'],
    ])
  })

  it('a kind that is not given is never sent, though the events of its camera arrive', async () => {
    const { rig, source, messages, open, held } = watching()
    await open(1, 104, ['motion'])
    // Not asked for at all, and asked for on a camera outside the stamp.
    await open(2, 105)
    await open(3, 106, ['boxes', 'motion'])
    expect(rig.said('values').at(-1)).toMatchObject({ stream: 3, given: [] })
    // The tracked frames are measured for every live stream, so they do arrive.
    expect(held(EventCategory.PipelineAnalyticsFrameTracked)).toBe(1)

    for (const camera of [104, 105, 106]) {
      source.tracked(camera, { capturedAt: rig.clock.wallNow(), detections: [detectionOf('t', 1)] })
      source.sound(camera)
    }
    source.motion(105)
    source.motion(106)
    await rig.run(2 * VALUES_SEND_EVERY_MS)

    expect([1, 2, 3].map((stream) => messages(stream).length)).toEqual([0, 0, 0])
  })

  it('an event of another camera is not sent on a stream', async () => {
    const { rig, source, sent, open } = watching()
    await open(1, 104, ['boxes', 'motion'])
    await open(2, 105, ['boxes', 'motion'])

    source.tracked(105, { capturedAt: rig.clock.wallNow(), detections: [detectionOf('gate', 1)] })
    source.motion(105, { capturedAt: rig.clock.wallNow() })
    await rig.run(2 * VALUES_SEND_EVERY_MS)

    expect(sent(1)).toEqual([])
    expect(
      sent(2)
        .flatMap(({ said }) => Object.keys(said))
        .sort(),
    ).toEqual(['boxes', 'motion'])
  })

  it('a kind is subscribed to from the first stream that is given it to the last that leaves, and `setValues []` leaves', async () => {
    const { rig, open, held } = watching()
    const holds = (): readonly number[] =>
      [EventCategory.MotionAnalysis, EventCategory.PipelineAudioInferenceResult].map(held)
    await open(1, 104)
    expect(holds()).toEqual([0, 0])

    rig.page.say({ t: 'setValues', stream: 1, values: ['motion'] })
    await open(2, 104, ['motion', 'audioLevel'])
    await open(3, 105, ['audioLevel'])
    expect(holds()).toEqual([1, 1])

    rig.page.say({ t: 'setValues', stream: 1, values: [] })
    await rig.run(20)
    expect(holds()).toEqual([1, 1])
    rig.page.say({ t: 'close', stream: 2 })
    await rig.run(20)
    expect(holds()).toEqual([0, 1])
    rig.page.say({ t: 'setValues', stream: 3, values: ['boxes'] })
    await rig.run(20)
    expect(holds()).toEqual([0, 0])
  })

  it('a value that cannot be read is said once for its stream and kind, and the next one is sent', async () => {
    const { rig, source, sent, open } = watching()
    await open(1, 104, ['motion'])

    const regions = [{ bbox: { x: 0, y: 0, w: 64, h: 36 }, pixelCount: 10, intensity: 1 }]
    source.motion(104, { frameWidth: 0, regions })
    source.motion(104, { frameWidth: 0, regions })
    await rig.run(VALUES_SEND_EVERY_MS)
    source.motion(104)
    await rig.run(VALUES_SEND_EVERY_MS)

    expect(rig.lines('media stream value left out')).toMatchObject([
      { deviceId: 104, meta: { stream: 1, kind: 'motion' } },
    ])
    expect(sent(1).map(({ said }) => said.motion?.on)).toEqual([false])
    expect(rig.page.units(1).length).toBeGreaterThan(5)
  })
})

const NO_MOTION = { kind: 'motion', reason: 'not-available' }

describe('the values of a stream that shows no live picture', () => {
  it('the welcome names `values`', async () => {
    const { rig } = watching()
    await rig.run(20)
    expect(rig.said('welcome')[0]?.features).toContain('values')
  })

  it('a stream that starts in the recordings is answered `not-available` and holds no subscription', async () => {
    const { rig, source, held } = watching({ recorded })
    rig.cameras.set(104, new SyntheticCamera(rig.clock, LOW, 5))
    rig.page.say({
      ...openLive(1, 104),
      start: { kind: 'recorded', atMs: 1_000 },
      values: ['motion', 'osd', 'sparkles'],
    })
    await rig.run(100)

    expect(rig.said('values')).toEqual([
      {
        t: 'values',
        stream: 1,
        given: [],
        refused: [
          { kind: 'motion', reason: 'not-available' },
          { kind: 'osd', reason: 'not-available' },
          { kind: 'sparkles', reason: 'unknown-kind' },
        ],
      },
    ])
    expect(source.held).toBe(0)
    expect(held(EventCategory.MotionAnalysis)).toBe(0)
  })

  it('a stream that goes over to the recordings gives its subscriptions back', async () => {
    const { rig, source, sent, open, held } = watching({ recorded })
    await open(1, 104, ['motion'])
    expect([source.held, held(EventCategory.MotionAnalysis)]).toEqual([2, 1])

    rig.page.say({ t: 'seek', stream: 1, atMs: 1_000, cmd: 2 })
    await rig.run(100)

    expect(rig.said('refused')).toEqual([])
    expect(source.held).toBe(0)
    const leaving = { t: 'values', stream: 1, given: [], refused: [NO_MOTION] }
    expect(rig.said('values')).toEqual([
      { t: 'values', stream: 1, given: ['motion'], refused: [] },
      leaving,
    ])

    // Nothing leaves after that answer, and it is said once, whatever the recordings do next.
    const before = sent(1).length
    source.motion(104)
    rig.page.say({ t: 'seek', stream: 1, atMs: 5_000, cmd: 3 })
    await rig.run(400)
    expect(sent(1)).toHaveLength(before)
    expect(rig.said('values')).toHaveLength(2)
  })

  it('a stream that was given nothing is not answered when it goes over to the recordings', async () => {
    const { rig, open } = watching({ recorded })
    await open(1, 104)
    rig.page.say({ t: 'seek', stream: 1, atMs: 1_000, cmd: 2 })
    await rig.run(100)
    expect(rig.said('values')).toEqual([])
  })

  it('what is asked while recordings are shown is kept: `not-available` now, given when live pictures begin', async () => {
    const { rig, source, sent, held } = watching({ recorded })
    rig.cameras.set(104, new SyntheticCamera(rig.clock, LOW, 5))
    rig.page.say({ ...openLive(1, 104), start: { kind: 'recorded', atMs: 1_000 } })
    await rig.run(100)
    rig.page.say({ t: 'setValues', stream: 1, values: ['motion'] })
    await rig.run(100)

    expect(rig.said('refused')).toEqual([])
    expect(rig.said('values')).toEqual([
      { t: 'values', stream: 1, given: [], refused: [NO_MOTION] },
    ])
    expect(held(EventCategory.MotionAnalysis)).toBe(0)

    rig.page.say({ t: 'goLive', stream: 1, cmd: 3 })
    await rig.run(400)
    expect(rig.said('values').map(({ given }) => given)).toEqual([[], ['motion']])
    source.motion(104)
    await rig.run(50)
    expect(sent(1)).toHaveLength(1)
  })

  it('a stream that is still opening is refused, and nothing is kept', async () => {
    const rig = new SessionRig('web-socket', HOME, {
      valueReach: reachOf(104),
      opener: { open: () => new Promise(() => {}) },
    })
    rig.page.say(openLive(1, 104))
    rig.page.say({ t: 'setValues', stream: 1, values: ['motion'] })
    await rig.run(50)
    expect(rig.said('refused')).toMatchObject([
      { stream: 1, command: 'setValues', reason: 'command-unsupported' },
    ])
    expect(rig.said('values')).toEqual([])
  })

  it('after `goLive` what it asked for is judged and answered again, and then sent', async () => {
    const { rig, source, sent, held } = watching({ recorded })
    rig.cameras.set(104, new SyntheticCamera(rig.clock, LOW, 5))
    rig.page.say({
      ...openLive(1, 104),
      start: { kind: 'recorded', atMs: 1_000 },
      values: ['motion'],
    })
    await rig.run(100)

    rig.page.say({ t: 'goLive', stream: 1, cmd: 3 })
    await rig.run(400)

    expect(rig.said('values').map(({ given }) => given)).toEqual([[], ['motion']])
    expect(held(EventCategory.MotionAnalysis)).toBe(1)
    source.motion(104)
    await rig.run(50)
    expect(sent(1)).toHaveLength(1)
  })
})

function boxOf(id: string, score: number) {
  return { id, kind: 'object', cls: 'person', score, label: null }
}
