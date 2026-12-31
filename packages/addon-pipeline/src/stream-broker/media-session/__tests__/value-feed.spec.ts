/** One subscription to the tracked frames of the bus, held only while a stream asks. */
import { describe, expect, it, vi } from 'vitest'
import { BusValueFeed, type TrackedFrameMoment } from '../value-feed.js'
import { TrackedFrameBus } from './fixtures/tracked-frame-bus.js'

function feed() {
  let now = 0
  const source = new TrackedFrameBus()
  const info = vi.fn()
  const made = new BusValueFeed({ eventBus: source.bus, logger: { info }, now: () => now })
  return {
    source,
    info,
    feed: made,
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

    expect(garden.heard).toEqual([
      { deviceId: 104, capturedAt: 1_700_000_000_123, runnerNodeId: 'agent-7' },
    ])
    expect(gardenToo.heard).toEqual(garden.heard)
    expect(gate.heard).toEqual([{ deviceId: 105 }])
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

  it('says what the subscription cost when it ends: what came, and what of it was for a watched camera', () => {
    const { source, feed: made, info, pass } = feed()
    const leave = made.watchTrackedFrames(104, () => {})

    for (let frame = 0; frame < 6; frame += 1) source.tracked(frame < 2 ? 104 : 200 + frame)
    source.other()
    pass(4_200)
    leave()

    expect(info).toHaveBeenCalledTimes(1)
    expect(info).toHaveBeenCalledWith('media value feed closed', {
      meta: { openMs: 4_200, delivered: 6, used: 2 },
    })
  })
})
