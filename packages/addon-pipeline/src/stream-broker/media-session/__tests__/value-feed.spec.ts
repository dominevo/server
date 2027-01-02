/** One subscription to the tracked frames of the bus, held only while a stream asks. */
import { EventCategory } from '@dominevo/types'
import { describe, expect, it, vi } from 'vitest'
import { VALUE_FEED_LINE_EVERY_MS } from '../limits.js'
import { BusValueFeed, type TrackedFrameMoment } from '../value-feed.js'
import { TrackedFrameBus } from './fixtures/tracked-frame-bus.js'

function feed() {
  let now = 0
  const source = new TrackedFrameBus()
  const info = vi.fn()
  const warn = vi.fn()
  const made = new BusValueFeed({ eventBus: source.bus, logger: { info, warn }, now: () => now })
  return {
    source,
    info,
    warn,
    feed: made,
    costs: (): readonly unknown[] => info.mock.calls.map(([, extras]) => extras?.meta),
    pass(ms: number): void {
      now += ms
    },
  }
}

const heardBy = (): {
  readonly heard: TrackedFrameMoment[]
  listen(frame: TrackedFrameMoment): void
} => {
  const heard: TrackedFrameMoment[] = []
  return { heard, listen: (frame) => void heard.push(frame) }
}

describe('the feed of tracked frames', () => {
  it('subscribes to nothing while nobody asks', () => {
    const { source, feed: made } = feed()

    source.tracked(104, { capturedAt: 1 })

    expect(source.subscribed).toBe(0)
    expect(made.isOpen).toBe(false)
  })

  it('holds one subscription for every stream, and gives it back when the last one leaves', () => {
    const { source, feed: made, info } = feed()

    const first = made.watchTrackedFrames(104, () => {})
    const second = made.watchTrackedFrames(104, () => {})
    const third = made.watchTrackedFrames(105, () => {})
    expect([source.subscribed, source.held]).toEqual([1, 1])

    first()
    third()
    expect(source.held).toBe(1)
    expect(info).not.toHaveBeenCalled()
    second()
    expect(source.held).toBe(0)
    expect(made.isOpen).toBe(false)

    made.watchTrackedFrames(104, () => {})
    expect([source.subscribed, source.held]).toEqual([2, 1])
  })

  it('hands a frame only to the streams of its camera, with what it says of its moment', () => {
    const { source, feed: made } = feed()
    const garden = heardBy()
    const gardenToo = heardBy()
    const gate = heardBy()
    made.watchTrackedFrames(104, garden.listen)
    made.watchTrackedFrames(104, gardenToo.listen)
    made.watchTrackedFrames(105, gate.listen)

    source.tracked(104, { capturedAt: 1_700_000_000_123, runnerNodeId: 'agent-7' })
    source.tracked(105)
    source.tracked(106, { capturedAt: 5 })
    source.other()

    expect(garden.heard).toMatchObject([
      { deviceId: 104, capturedAt: 1_700_000_000_123, runnerNodeId: 'agent-7' },
    ])
    expect(gardenToo.heard).toEqual(garden.heard)
    expect(gate.heard).toMatchObject([{ deviceId: 105 }])
    expect(gate.heard).toHaveLength(1)
  })

  it('stops handing frames to a stream that left, while another of the same camera goes on', () => {
    const { source, feed: made } = feed()
    const left = heardBy()
    const stays = heardBy()
    const leave = made.watchTrackedFrames(104, left.listen)
    made.watchTrackedFrames(104, stays.listen)

    leave()
    leave()
    source.tracked(104)

    expect(left.heard).toEqual([])
    expect(stays.heard).toHaveLength(1)
  })

  it('says what the subscription cost when the first one ends: what came, and what of it was for a watched camera', () => {
    const { source, feed: made, info, costs, pass } = feed()
    const leave = made.watchTrackedFrames(104, () => {})

    for (let frame = 0; frame < 6; frame += 1) source.tracked(frame < 2 ? 104 : 200 + frame)
    source.other()
    pass(4_200)
    leave()

    expect(info.mock.calls[0]?.[0]).toBe('media value feed closed')
    expect(costs()).toEqual([{ subscriptions: 1, openMs: 4_200, delivered: 6, used: 2 }])
  })

  it('a page that opens and closes writes no line each time: the sums, every ten minutes at most', () => {
    const { source, feed: made, costs, pass } = feed()
    const view = (): void => {
      const leave = made.watchTrackedFrames(104, () => {})
      source.tracked(104)
      source.tracked(105)
      pass(1_000)
      leave()
      pass(1_000)
    }

    for (let views = 0; views < 400; views += 1) view()

    // The first at once; then 299 more subscriptions in the 10 minutes after it, and the rest.
    expect(costs()).toEqual([
      { subscriptions: 1, openMs: 1_000, delivered: 2, used: 1 },
      { subscriptions: 300, openMs: 300_000, delivered: 600, used: 300 },
    ])
    pass(VALUE_FEED_LINE_EVERY_MS)
    view()
    expect(costs()[2]).toEqual({ subscriptions: 100, openMs: 100_000, delivered: 200, used: 100 })
  })

  it('a stream whose listener throws does not cost the others their frames, and is said once', () => {
    const { source, feed: made, warn } = feed()
    const good = heardBy()
    made.watchTrackedFrames(104, () => {
      throw new Error('broken stream')
    })
    made.watchTrackedFrames(104, good.listen)

    expect(() => source.tracked(104)).not.toThrow()
    source.tracked(104)

    expect(good.heard).toHaveLength(2)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('media value feed failed', {
      meta: { step: 'listener', error: 'broken stream' },
    })
  })

  it('a bus that refuses the subscription costs the stream nothing: no throw, one line, and the next stream asks again', () => {
    const info = vi.fn()
    const warn = vi.fn()
    const source = new TrackedFrameBus()
    let refuses = true
    const made = new BusValueFeed({
      eventBus: {
        subscribe: (...args: Parameters<typeof source.bus.subscribe>) => {
          if (refuses) throw new Error('bus is down')
          return source.bus.subscribe(...args)
        },
      },
      logger: { info, warn },
    })
    const first = heardBy()

    const leave = made.watchTrackedFrames(104, first.listen)
    made.watchTrackedFrames(105, () => {})
    expect(made.isOpen).toBe(false)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn).toHaveBeenCalledWith('media value feed failed', {
      meta: { step: 'subscribe', error: 'bus is down' },
    })

    refuses = false
    made.watchTrackedFrames(106, () => {})
    source.tracked(104)
    expect(first.heard).toHaveLength(1)
    expect(() => leave()).not.toThrow()
  })

  it('a bus that throws when the subscription is given back is said once, and the feed opens again', () => {
    const info = vi.fn()
    const warn = vi.fn()
    let subscribed = 0
    const made = new BusValueFeed({
      eventBus: {
        subscribe: () => {
          subscribed += 1
          return () => {
            throw new Error('already gone')
          }
        },
      },
      logger: { info, warn },
    })

    expect(() => made.watchTrackedFrames(104, () => {})()).not.toThrow()
    expect(() => made.watchTrackedFrames(104, () => {})()).not.toThrow()

    expect(made.isOpen).toBe(false)
    expect(subscribed).toBe(2)
    expect(warn).toHaveBeenCalledTimes(1)
    expect(warn.mock.calls[0]?.[1]?.meta).toEqual({ step: 'unsubscribe', error: 'already gone' })
  })

  it('holds one subscription per kind, from the first stream that asks for that kind to the last that leaves', () => {
    const { source, feed: made } = feed()
    const held = (): readonly number[] =>
      [
        EventCategory.PipelineAnalyticsFrameTracked,
        EventCategory.MotionAnalysis,
        EventCategory.PipelineAudioInferenceResult,
      ].map((category) => source.heldFor(category))

    const boxes = made.watchTrackedFrames(104, () => {})
    expect(held()).toEqual([1, 0, 0])
    const motion = made.watchMotion(104, () => {})
    const motionToo = made.watchMotion(105, () => {})
    const sound = made.watchSoundWindows(104, () => {})
    expect(held()).toEqual([1, 1, 1])
    expect(source.subscribed).toBe(3)

    motion()
    expect(held()).toEqual([1, 1, 1])
    motionToo()
    expect(held()).toEqual([1, 0, 1])
    boxes()
    sound()
    expect(held()).toEqual([0, 0, 0])
    expect(made.isOpen).toBe(false)
  })

  it('hands motion to the streams of the camera its event comes from, and a window of sound to those of its own', () => {
    const { source, feed: made } = feed()
    const motion: unknown[] = []
    const sound: unknown[] = []
    made.watchMotion(104, (said) => void motion.push(said))
    made.watchSoundWindows(104, (said) => void sound.push(said))

    source.motion(104, { capturedAt: 7 })
    source.motion(105)
    source.sound(104, { level: { rms: 0.1, dbfs: -20 } })
    source.sound(105)
    source.tracked(104)

    expect(motion).toMatchObject([{ deviceId: 104, motion: { detected: false, capturedAt: 7 } }])
    expect(motion).toHaveLength(1)
    expect(sound).toMatchObject([{ deviceId: 104, frame: { level: { dbfs: -20 } } }])
    expect(sound).toHaveLength(1)
  })

  it('an event of a camera nobody watches is counted and left: the cost says what came and what was used', () => {
    const { source, feed: made, costs } = feed()
    const leave = made.watchMotion(104, () => {})

    source.motion(104)
    source.motion(105)
    source.motion(106)
    leave()

    expect(costs()).toEqual([{ subscriptions: 1, openMs: 0, delivered: 3, used: 1 }])
  })
})
