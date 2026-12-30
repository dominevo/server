import type { VideoConfig } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type LivePicture, LiveSink, type LiveSinkEvents } from '../live-sink'
import { fakeScreen } from './fake-media'

const h264: VideoConfig = {
  codec: 'h264',
  width: 320,
  height: 180,
  codecString: 'avc1.64000b',
  parameterSets: [Uint8Array.of(0x67, 0x64, 0, 0x0b, 1), Uint8Array.of(0x68, 1)],
}
const flush = async (ms = 0): Promise<void> => void (await vi.advanceTimersByTimeAsync(ms))
const picture = (timeMs: number, more: Partial<LivePicture> = {}): LivePicture => ({
  timeMs,
  keyframe: timeMs === 0,
  burst: false,
  capturedAtMs: 1_000_000 + timeMs,
  payload: Uint8Array.of(0, 0, 0, 1, 9),
  ...more,
})

function opened() {
  const screen = fakeScreen()
  const events = {
    shown: vi.fn<LiveSinkEvents['shown']>(),
    stalled: vi.fn<LiveSinkEvents['stalled']>(),
    failed: vi.fn<LiveSinkEvents['failed']>(),
    drawn: vi.fn<NonNullable<LiveSinkEvents['drawn']>>(),
  }
  const sink = new LiveSink(screen.video, screen.choice, events, () => performance.now())
  const feed = sink.feed()
  feed.config(h264)
  /** A keyframe, one more for the decoder, and the picture that was asked for. */
  const position = (from: number, more: Partial<LivePicture> = {}): void => {
    feed.records('now')
    const moment = (timeMs: number): number => from + timeMs
    feed.picture(picture(0, { burst: true, capturedAtMs: moment(0) }))
    feed.picture(picture(40, { burst: true, capturedAtMs: moment(40) }))
    feed.picture(picture(80, { isTarget: true, capturedAtMs: moment(80), ...more }))
  }
  const live = async (): Promise<void> => {
    feed.picture(picture(0))
    feed.picture(picture(40))
    await flush()
    screen.draw()
    await flush()
  }
  return { screen, events, sink, feed, position, live }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('a recording in the video element of a live view', () => {
  it('goes to the picture that was asked for, and not to those before it', async () => {
    const { screen, sink, position, live } = opened()
    await live()
    const before = screen.video.currentTime
    position(5_000)
    await flush()
    expect(screen.video.currentTime).toBeGreaterThan(before + 1)
    screen.draw()
    expect(sink.shownCapturedAtMs).toBe(5_080)
  })

  it('does not tell of a picture for the decoder, should the browser draw one', async () => {
    const { screen, events, sink, position, live } = opened()
    await live()
    position(5_000)
    await flush()
    const target = screen.video.currentTime
    const told = events.drawn.mock.calls.length
    screen.draw(target - 0.0125)
    expect(events.drawn.mock.calls).toHaveLength(told)
    expect(sink.shownCapturedAtMs).not.toBe(5_040)
  })

  it('shows the newest of many that stand', async () => {
    const { screen, sink, position } = opened()
    for (const from of [1_000, 2_000, 3_000]) position(from, { still: true })
    await flush()
    screen.draw()
    expect(sink.shownCapturedAtMs).toBe(3_080)
    expect(screen.video.paused).toBe(true)
  })

  it('never calls a picture that stands a stall, unless it should move', async () => {
    const { screen, events, sink, feed, position } = opened()
    position(1_000)
    await flush()
    screen.draw()
    await flush(20_000)
    expect(events.stalled).not.toHaveBeenCalled()
    sink.plays(true)
    feed.picture(picture(120))
    await flush(20_000)
    expect(events.stalled).toHaveBeenCalled()
  })

  it('does not play a paused one because the page is back', async () => {
    const { screen, sink, position } = opened()
    position(1_000)
    await flush()
    screen.draw()
    const play = vi.spyOn(screen.video, 'play')
    sink.resume()
    await flush(1_000)
    expect(play).not.toHaveBeenCalled()
    expect(screen.video.paused).toBe(true)
  })

  it('keeps its last picture until the live ones have caught up', async () => {
    const { screen, events, sink, feed, position } = opened()
    position(1_000)
    await flush()
    screen.draw()
    await flush()
    const at = screen.video.currentTime
    feed.restarts()
    feed.picture(picture(0, { burst: true, capturedAtMs: 9_000 }))
    feed.picture(picture(40, { burst: true, capturedAtMs: 9_040 }))
    await flush(300)
    expect(screen.video.currentTime).toBe(at)
    feed.picture(picture(80, { capturedAtMs: 9_080 }))
    await flush(300)
    expect(screen.video.currentTime).toBeGreaterThan(at)
    screen.draw()
    expect(events.drawn.mock.calls.at(-1)?.[0].role).toBeUndefined()
    expect(sink.shownCapturedAtMs).toBeGreaterThanOrEqual(9_000)
    expect(screen.video.paused).toBe(false)
  })
  it('keeps no more behind the picture than a live one does, however long it plays', async () => {
    const { screen, sink, feed, position } = opened()
    position(5_000)
    sink.plays(true)
    await flush()
    screen.draw()
    for (let timeMs = 120; timeMs <= 60_000; timeMs += 40) feed.picture(picture(timeMs))
    await flush()
    const { video } = screen
    for (let left = 60; left > 0; left -= 1) {
      screen.draw(video.currentTime + 1)
      await flush(250)
    }
    const first = screen.source().buffer?.entries[0]?.start ?? 0
    expect(video.currentTime).toBeGreaterThan(40)
    expect(video.currentTime - first / 1_000).toBeLessThan(25)
  })
})
