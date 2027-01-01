import type { VideoConfig } from '@dominevo/types/media-protocol'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { type LivePicture, LiveSink, type LiveSinkEvents, type PictureFeed } from '../live-sink'
import { type FakeSourceBuffer, fakeScreen } from './fake-media'

const h264: VideoConfig = {
  codec: 'h264',
  width: 320,
  height: 180,
  codecString: 'avc1.64000b',
  parameterSets: [Uint8Array.of(0x67, 0x64, 0, 0x0b, 1), Uint8Array.of(0x68, 1)],
}
const other: VideoConfig = { ...h264, codecString: 'avc1.640028' }
const picture = (timeMs: number, more: Partial<LivePicture> = {}): LivePicture => ({
  timeMs,
  keyframe: false,
  burst: false,
  capturedAtMs: 1_000_000 + timeMs,
  payload: Uint8Array.of(0, 0, 0, 1, 9),
  ...more,
})
const flush = async (): Promise<void> => void (await vi.advanceTimersByTimeAsync(0))

async function opened(now: () => number = () => performance.now(), screen = fakeScreen()) {
  const events = {
    shown: vi.fn<LiveSinkEvents['shown']>(),
    stalled: vi.fn<LiveSinkEvents['stalled']>(),
    failed: vi.fn<LiveSinkEvents['failed']>(),
  }
  const sink = new LiveSink(screen.video, screen.choice, events, now)
  screen.source().open()
  const buffer = (): FakeSourceBuffer => {
    const found = screen.source().buffer
    if (found === null) throw new Error('nothing was appended')
    return found
  }
  /** A keyframe and the pictures after it, as the hub sends them when it attaches. */
  const burst = (feed: PictureFeed, count: number, from = 0): void => {
    feed.picture(picture(from, { keyframe: true }))
    for (let index = 1; index < count; index += 1) {
      feed.picture(picture(from + index * 40, { burst: index < count - 1 }))
    }
  }
  return { screen, events, sink, buffer, burst }
}

beforeEach(() => void vi.useFakeTimers())
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('the source and the video element', () => {
  const none = { shown: () => undefined, stalled: () => undefined, failed: () => undefined }

  it('gives the source itself: a page from a file gets no picture from an address', () => {
    const screen = fakeScreen()
    const sink = new LiveSink(screen.video, screen.choice, none)
    expect(screen.video.srcObject).toBe(screen.source())
    expect(screen.video.hasAttribute('src')).toBe(false)
    sink.close()
    expect(screen.video.srcObject).toBeNull()
  })

  it('gives its address where the element takes nothing else', () => {
    const screen = fakeScreen(undefined, 'address')
    const sink = new LiveSink(screen.video, screen.choice, none)
    expect(screen.video.getAttribute('src')).toBe('blob:one')
    sink.close()
    expect(screen.video.hasAttribute('src')).toBe(false)
  })
})

describe('the picture of a stream', () => {
  it('appends the first picture alone, draws it, and then goes to the live edge', async () => {
    const { screen, events, sink, buffer, burst } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    burst(feed, 50)
    await flush()
    expect(buffer().appends.map(({ init, pictures }) => [init, pictures])).toEqual([
      [true, 1],
      [false, 49],
    ])
    expect(screen.video.currentTime).toBe(0)
    screen.draw(0)
    expect(events.shown).toHaveBeenCalledExactlyOnceWith(feed.id)
    expect(sink.shownCapturedAtMs).toBe(1_000_000)
    // The end of the media, less the target.
    expect(screen.video.currentTime).toBeCloseTo(2.01 - 0.25)
  })

  it('waits for a keyframe, and for a config', async () => {
    const { sink, screen } = await opened()
    const feed = sink.feed()
    feed.picture(picture(0, { keyframe: true }))
    feed.config(h264)
    feed.picture(picture(40))
    await flush()
    expect(screen.source().buffer).toBeNull()
  })

  it('goes on from the keyframe of a source that starts again, with its new config', async () => {
    const { sink, buffer } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    feed.picture(picture(0, { keyframe: true }))
    await flush()
    // The sound of the source before must not be taken for that of the new one.
    const before = feed.part
    feed.restarts()
    expect(feed.part).not.toBe(before)
    feed.config(other)
    feed.picture(picture(40))
    feed.picture(picture(90_000, { keyframe: true }))
    feed.picture(picture(90_200))
    await flush()
    expect(buffer().types).toEqual([
      'video/mp4; codecs="avc1.64000b"',
      'video/mp4; codecs="avc1.640028"',
    ])
    expect(buffer().entries).toEqual([
      { start: 0, end: 50 },
      { start: 50, end: 250 },
      { start: 250, end: 450 },
    ])
  })

  it('makes room when the browser says it is full, and fails when there is none', async () => {
    const { sink, buffer, burst, screen, events } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    burst(feed, 200)
    await flush()
    screen.draw(0)
    screen.draw(7)
    buffer().fullOnce = true
    feed.picture(picture(8_000))
    await flush()
    expect(buffer().entries[0]?.start).toBeGreaterThan(5_000)
    expect(events.failed).not.toHaveBeenCalled()
    screen.video.currentTime = 0
    buffer().fullOnce = true
    feed.picture(picture(8_040))
    await flush()
    expect(events.failed).toHaveBeenCalledExactlyOnceWith('full', null)
  })

  it('tells of a picture that stands still, not while the page is away', async () => {
    const { sink, screen, events } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    feed.picture(picture(0, { keyframe: true }))
    await flush()
    screen.draw(0)
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true)
    await vi.advanceTimersByTimeAsync(5_000)
    expect(events.stalled).not.toHaveBeenCalled()
    hidden.mockReturnValue(false)
    await vi.advanceTimersByTimeAsync(1_500)
    expect(events.stalled.mock.calls[0]).toEqual([
      feed.id,
      { isNew: true, forMs: expect.any(Number) },
    ])
    expect(events.stalled.mock.calls.filter(([, { isNew }]) => isNew)).toHaveLength(1)
    // It goes on telling for how long.
    await vi.advanceTimersByTimeAsync(3_000)
    expect(events.stalled.mock.lastCall?.[1].forMs).toBeGreaterThan(4_000)
    hidden.mockRestore()
  })

  it('does not take the sleep of the device for a stall', async () => {
    let sleptMs = 0
    const { sink, screen, events } = await opened(() => performance.now() + sleptMs)
    const feed = sink.feed()
    feed.config(h264)
    feed.picture(picture(0, { keyframe: true }))
    await flush()
    screen.draw(0)
    await vi.advanceTimersByTimeAsync(500)
    sleptMs = 3_600_000
    await vi.advanceTimersByTimeAsync(1_000)
    expect(events.stalled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(500)
    expect(events.stalled).toHaveBeenCalled()
  })

  it('says what was being decoded when the decoder gives up, once', async () => {
    const { sink, screen, events } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    feed.picture(picture(0, { keyframe: true }))
    Object.defineProperty(screen.video, 'error', { value: { code: 3 } })
    screen.video.dispatchEvent(new Event('error'))
    screen.video.dispatchEvent(new Event('error'))
    expect(events.failed).toHaveBeenCalledExactlyOnceWith('media 3', 'avc1.64000b')
    // The last picture stays until the owner lets go.
    expect(screen.video.srcObject).not.toBeNull()
    sink.close()
    expect(screen.video.srcObject).toBeNull()
  })
})

describe('what a sink holds', () => {
  it('goes with it: the address of the source and the tick', async () => {
    const { sink } = await opened(undefined, fakeScreen(undefined, 'address'))
    const revoked = vi.spyOn(URL, 'revokeObjectURL')
    expect(vi.getTimerCount()).toBe(1)
    sink.close()
    sink.close()
    expect(revoked).toHaveBeenCalledExactlyOnceWith('blob:one')
    expect(vi.getTimerCount()).toBe(0)
  })

  it('is refused another screen: a managed source would not open', async () => {
    const { screen } = await opened()
    expect(screen.video.disableRemotePlayback).toBe(true)
  })

  it('does not grow: what was watched long ago is taken out', async () => {
    const { sink, screen, buffer } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    for (let at = 0; at < 60_000; at += 200) {
      feed.picture(picture(at, { keyframe: at === 0 }))
      await flush()
      screen.draw(Math.max(0, buffer().buffered.end(0) - 0.1))
    }
    const { buffered } = buffer()
    expect(buffered.end(0) - buffered.start(0)).toBeLessThan(25)
  })
})

describe('a config that is told again', () => {
  const copyOf = (config: VideoConfig): VideoConfig => ({
    ...config,
    parameterSets: config.parameterSets.map((set) => set.slice()),
  })
  const shape = (buffer: FakeSourceBuffer): readonly (readonly [boolean, number])[] =>
    buffer.appends.map(({ init, pictures }) => [init, pictures])
  const key = (timeMs: number): LivePicture => picture(timeMs, { keyframe: true })

  it('is nothing new: no other init segment, and what is appended is not split', async () => {
    const { sink, buffer } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    feed.picture(key(0))
    for (let at = 1; at <= 3; at += 1) {
      feed.config(copyOf(h264))
      feed.picture(key(at * 40))
    }
    await flush()
    expect(shape(buffer())).toEqual([
      [true, 1],
      [false, 3],
    ])
  })

  it.each<[string, VideoConfig]>([
    ['codec string', other],
    ['width', { ...h264, width: 640 }],
    ['height', { ...h264, height: 360 }],
    ['parameter sets', { ...h264, parameterSets: [Uint8Array.of(0x67, 0x64, 0, 0x0b, 2)] }],
  ])('with another %s is given to the decoder', async (_what, next) => {
    const { sink, buffer } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    feed.picture(key(0))
    // A record needs a set of each kind.
    const sets = [next.parameterSets[0] ?? h264.parameterSets[0], h264.parameterSets[1]]
    feed.config({ ...next, parameterSets: sets.flatMap((set) => (set ? [set] : [])) })
    feed.picture(key(40))
    await flush()
    expect(buffer().appends.filter(({ init }) => init)).toHaveLength(2)
  })

  it('stays to be given while the decoder does not have it yet', async () => {
    const { sink, buffer } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    feed.picture(key(0))
    feed.config(other)
    feed.config(copyOf(other))
    feed.picture(picture(40))
    feed.picture(key(80))
    await flush()
    expect(shape(buffer())).toEqual([
      [true, 1],
      [false, 1],
      [true, 1],
    ])
  })

  it('is not given again after another one that no picture used', async () => {
    const { sink, buffer } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    feed.picture(key(0))
    feed.config(other)
    feed.config(copyOf(h264))
    feed.picture(key(40))
    await flush()
    expect(buffer().appends.filter(({ init }) => init)).toHaveLength(1)
  })

  it('leaves each collected picture with the one it came with', async () => {
    const { sink, buffer, burst } = await opened()
    const low = sink.feed()
    low.config(h264)
    burst(low, 3)
    await flush()
    const before = buffer().appends.length
    const high = sink.feed()
    high.config({ ...h264, width: 640 })
    high.picture(picture(0, { keyframe: true, burst: true }))
    high.config(other)
    high.picture(picture(40, { keyframe: true }))
    await flush()
    expect(shape(buffer()).slice(before)).toEqual([
      [true, 1],
      [true, 1],
    ])
  })
})

describe('a second stream', () => {
  it('that never catches up is not collected without end: it starts again at a keyframe', async () => {
    const { sink, buffer, burst } = await opened()
    const low = sink.feed()
    low.config(h264)
    burst(low, 3)
    await flush()
    const high = sink.feed()
    high.config(other)
    high.picture(picture(0, { keyframe: true }))
    for (let index = 1; index <= 1_500; index += 1) {
      high.picture(picture(index * 40, { burst: true }))
    }
    // It says it caught up, but its start is gone.
    high.picture(picture(60_040))
    await flush()
    expect(buffer().types).toHaveLength(1)
    high.picture(picture(60_080, { keyframe: true, burst: true }))
    high.picture(picture(60_120))
    await flush()
    expect(buffer().types).toHaveLength(2)
    expect(buffer().appends.at(-1)?.pictures).toBe(2)
  })

  it('is collected beside the first and takes over at once when it caught up', async () => {
    const { sink, screen, buffer, burst, events } = await opened()
    const low = sink.feed()
    low.config(h264)
    burst(low, 25)
    await flush()
    screen.draw(0)
    screen.draw(0.8)
    const high = sink.feed()
    high.config(other)
    high.picture(picture(0, { keyframe: true }))
    high.picture(picture(40, { burst: true }))
    await flush()
    // Until then the first goes on.
    low.picture(picture(1_000))
    await flush()
    expect(buffer().types).toHaveLength(1)
    const takeoverAt = buffer().buffered.end(0)
    high.picture(picture(80))
    low.picture(picture(1_040))
    await flush()
    expect(buffer().types).toHaveLength(2)
    expect(screen.video.currentTime).toBeGreaterThanOrEqual(takeoverAt)
    expect(events.shown).toHaveBeenCalledTimes(1)
    screen.draw()
    expect(events.shown).toHaveBeenLastCalledWith(high.id)
    // What the first still says is not appended: three pictures of the second, none of the first.
    expect(buffer().appends.at(-1)?.pictures).toBe(3)
  })

  it('that is closed before it caught up changes nothing', async () => {
    const { sink, buffer, burst } = await opened()
    const low = sink.feed()
    low.config(h264)
    burst(low, 3)
    const high = sink.feed()
    high.config(other)
    high.picture(picture(0, { keyframe: true }))
    high.close()
    high.picture(picture(40))
    low.picture(picture(120))
    await flush()
    expect(buffer().types).toHaveLength(1)
    expect(buffer().entries).toHaveLength(4)
  })
})

describe('a source that starts again', () => {
  /** The burst of the new run: the pictures of the last seconds again, then the one of now. */
  const again = (feed: PictureFeed, count: number, from: number): void => {
    feed.picture(picture(from, { keyframe: true, burst: true }))
    for (let index = 1; index < count; index += 1) {
      feed.picture(picture(from + index * 40, { burst: true }))
    }
  }

  it('shows nothing of its burst: the last picture stays, then the newest one', async () => {
    const { sink, screen, buffer, burst } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    burst(feed, 34)
    await flush()
    screen.draw(0)
    screen.draw()
    const shownAt = screen.video.currentTime
    const end = buffer().buffered.end(0)
    const before = feed.part
    feed.restarts()
    feed.config(other)
    again(feed, 72, 500_000)
    await vi.advanceTimersByTimeAsync(600)
    // What was seen a moment ago is not played again.
    expect(buffer().buffered.end(0)).toBe(end)
    expect(screen.video.currentTime).toBe(shownAt)
    expect(sink.moment).toBeNull()
    feed.picture(picture(500_000 + 72 * 40))
    await flush()
    expect(buffer().types).toHaveLength(2)
    expect(buffer().appends.at(-1)?.pictures).toBe(73)
    const edge = buffer().buffered.end(0)
    expect(screen.video.currentTime).toBeCloseTo(edge - 0.25)
    screen.draw()
    expect(sink.moment?.part).toBe(feed.part)
    expect(sink.moment?.part).not.toBe(before)
    // From here on each picture goes straight to the screen again.
    feed.picture(picture(500_000 + 73 * 40))
    await flush()
    expect(buffer().buffered.end(0)).toBeCloseTo(edge + 0.04)
  })

  it('before its first picture was drawn: that one is shown, and then the newest', async () => {
    const { sink, screen, events, buffer, burst } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    burst(feed, 34)
    await flush()
    const end = buffer().buffered.end(0)
    feed.restarts()
    again(feed, 72, 500_000)
    await flush()
    expect(buffer().buffered.end(0)).toBe(end)
    screen.draw()
    expect(events.shown).toHaveBeenCalledExactlyOnceWith(feed.id)
    feed.picture(picture(500_000 + 72 * 40))
    await flush()
    expect(screen.video.currentTime).toBeCloseTo(buffer().buffered.end(0) - 0.25)
  })

  it('is no stall while its pictures arrive, and is one when they do not', async () => {
    const { sink, screen, events, burst } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    burst(feed, 34)
    await flush()
    screen.draw(0)
    await vi.advanceTimersByTimeAsync(900)
    feed.restarts()
    feed.picture(picture(500_000, { keyframe: true, burst: true }))
    for (let index = 1; index <= 10; index += 1) {
      await vi.advanceTimersByTimeAsync(250)
      feed.picture(picture(500_000 + index * 40, { burst: true }))
    }
    expect(events.stalled).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1_500)
    expect(events.stalled).toHaveBeenCalled()
  })

  it('and never catches up is a stall in the end, whatever arrives', async () => {
    const { sink, screen, events, burst } = await opened()
    const feed = sink.feed()
    feed.config(h264)
    burst(feed, 34)
    await flush()
    screen.draw(0)
    feed.restarts()
    feed.picture(picture(500_000, { keyframe: true, burst: true }))
    for (let index = 1; index <= 24; index += 1) {
      await vi.advanceTimersByTimeAsync(250)
      feed.picture(picture(500_000 + index * 40, { burst: true }))
    }
    expect(events.stalled).toHaveBeenCalled()
  })
})
