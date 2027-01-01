import { describe, expect, it, vi } from 'vitest'
import {
  brightnessSpan,
  createTapResolver,
  DOUBLE_TAP_MS,
  HOLD_EDGE_GUARD_PX,
  HOLD_END_GUARD_MS,
  holdDirection,
  holdEnd,
  holdPlace,
  holdSeconds,
  holdSteps,
  holdTarget,
  inBand,
  swipeKind,
  type SwipeStart,
  tapZone,
  volumeAfterDrag,
} from '../media-player-gestures.js'

describe('tapZone', () => {
  it('splits the width in thirds', () => {
    expect(tapZone(10, 300)).toBe('left')
    expect(tapZone(150, 300)).toBe('centre')
    expect(tapZone(290, 300)).toBe('right')
  })
  it('is the centre before the width is known', () => {
    expect(tapZone(10, 0)).toBe('centre')
  })
})

describe('createTapResolver', () => {
  const setup = () => {
    vi.useFakeTimers()
    const onSingle = vi.fn()
    const onSeek = vi.fn()
    const resolver = createTapResolver({ onSingle, onSeek })
    return { onSingle, onSeek, resolver }
  }

  it('a lone tap is a single tap once the double-tap window has passed', () => {
    const { onSingle, onSeek, resolver } = setup()
    resolver.tap(150, 300)
    expect(onSingle).not.toHaveBeenCalled()
    vi.advanceTimersByTime(DOUBLE_TAP_MS)
    expect(onSingle).toHaveBeenCalledTimes(1)
    expect(onSeek).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('two taps on the right third seek forward and never toggle the controls', () => {
    const { onSingle, onSeek, resolver } = setup()
    resolver.tap(280, 300)
    vi.advanceTimersByTime(DOUBLE_TAP_MS - 50)
    resolver.tap(280, 300)
    vi.advanceTimersByTime(DOUBLE_TAP_MS * 2)
    expect(onSeek).toHaveBeenCalledTimes(1)
    expect(onSeek).toHaveBeenCalledWith(1)
    expect(onSingle).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('two taps on the left third seek back', () => {
    const { onSeek, resolver } = setup()
    resolver.tap(20, 300)
    resolver.tap(20, 300)
    expect(onSeek).toHaveBeenCalledWith(-1)
    vi.useRealTimers()
  })

  it('further taps right after a double tap keep seeking', () => {
    const { onSeek, onSingle, resolver } = setup()
    resolver.tap(280, 300)
    resolver.tap(280, 300)
    vi.advanceTimersByTime(DOUBLE_TAP_MS - 50)
    resolver.tap(280, 300)
    expect(onSeek).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(DOUBLE_TAP_MS * 2)
    expect(onSingle).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('taps on opposite thirds are two single taps, not a seek', () => {
    const { onSeek, onSingle, resolver } = setup()
    resolver.tap(20, 300)
    resolver.tap(280, 300)
    vi.advanceTimersByTime(DOUBLE_TAP_MS * 2)
    expect(onSeek).not.toHaveBeenCalled()
    expect(onSingle).toHaveBeenCalledTimes(1)
    vi.useRealTimers()
  })

  it('two taps in the centre toggle once, not twice', () => {
    const { onSeek, onSingle, resolver } = setup()
    resolver.tap(150, 300)
    resolver.tap(150, 300)
    vi.advanceTimersByTime(DOUBLE_TAP_MS * 2)
    expect(onSingle).toHaveBeenCalledTimes(1)
    expect(onSeek).not.toHaveBeenCalled()
    vi.useRealTimers()
  })

  it('cancel drops a pending single tap', () => {
    const { onSingle, resolver } = setup()
    resolver.tap(150, 300)
    resolver.cancel()
    vi.advanceTimersByTime(DOUBLE_TAP_MS * 2)
    expect(onSingle).not.toHaveBeenCalled()
    vi.useRealTimers()
  })
})

// A phone on its side: 800 wide, a notch 40 wide at the right, a status bar 20 high.
const start = (over: Partial<SwipeStart>): SwipeStart => ({
  startX: 400,
  startY: 40,
  width: 800,
  dx: 0,
  dy: 0,
  insetTop: 20,
  insetRight: 40,
  volume: true,
  brightness: true,
  ...over,
})

describe('which swipe a drag is', () => {
  it('a vertical drag is the volume only at the right edge, inset included', () => {
    expect(swipeKind(start({ startX: 694, startY: 200, dy: -30 }))).toBe('volume')
    expect(swipeKind(start({ startX: 799, startY: 200, dy: 30 }))).toBe('volume')
    expect(swipeKind(start({ startX: 693, startY: 200, dy: -30 }))).toBeNull()
    expect(swipeKind(start({ startX: 500, startY: 200, dy: -30 }))).toBeNull()
  })

  it('a sideways drag is the brightness only from the top centre', () => {
    expect(swipeKind(start({ dx: 30 }))).toBe('brightness')
    expect(swipeKind(start({ startX: 216, startY: 70, dx: -30 }))).toBe('brightness')
    expect(swipeKind(start({ startX: 215, dx: 30 }))).toBeNull()
    expect(swipeKind(start({ startX: 585, dx: 30 }))).toBeNull()
    expect(swipeKind(start({ startY: 71, dx: 30 }))).toBeNull()
  })

  it('the other direction, or too small a move, is no swipe', () => {
    expect(swipeKind(start({ dy: 30 }))).toBeNull()
    expect(swipeKind(start({ startX: 780, dx: 30, dy: 10 }))).toBeNull()
    expect(swipeKind(start({ dx: 5 }))).toBeNull()
    expect(swipeKind(start({ startX: 780, dy: 5 }))).toBeNull()
  })

  it('a swipe that is not offered, or a surface not measured, is no swipe', () => {
    expect(swipeKind(start({ dx: 30, brightness: false }))).toBeNull()
    expect(swipeKind(start({ startX: 780, dy: 30, volume: false }))).toBeNull()
    expect(swipeKind(start({ dx: 30, width: 0 }))).toBeNull()
  })

  it('the whole brightness range is a drag as wide as the zone', () => {
    expect(brightnessSpan(800)).toBeCloseTo(368)
  })

  it('swiping up raises the volume, down lowers it, within 0..1', () => {
    expect(volumeAfterDrag(0.5, -100, 400)).toBeCloseTo(0.75)
    expect(volumeAfterDrag(0.5, 100, 400)).toBeCloseTo(0.25)
    expect(volumeAfterDrag(0.9, -400, 400)).toBe(1)
    expect(volumeAfterDrag(0.1, 400, 400)).toBe(0)
  })
})

describe('a finger held on a side of the picture', () => {
  const at = (x: number, y = 300) => ({ x, y, width: 390, band: null, insetLeft: 0 })
  it('goes back on the left third, forward on the right, nowhere in the middle', () => {
    expect(holdDirection(at(60))).toBe(-1)
    expect(holdDirection(at(330))).toBe(1)
    expect(holdDirection(at(195))).toBeNull()
  })
  it('does not start on the strip at the left edge, where the side handle is', () => {
    expect(holdDirection(at(HOLD_EDGE_GUARD_PX - 1))).toBeNull()
    expect(holdDirection({ ...at(50), insetLeft: 47 })).toBeNull()
    expect(holdDirection({ ...at(100), insetLeft: 47 })).toBe(-1)
  })
  it('starts on the picture only when the picture is a band of the screen', () => {
    const band = { top: 100, bottom: 320 }
    expect(holdDirection({ ...at(330, 200), band })).toBe(1)
    expect(holdDirection({ ...at(330, 90), band })).toBeNull()
    expect(holdDirection({ ...at(330, 500), band })).toBeNull()
  })
  it('moves one step at once and one more for each second held', () => {
    expect(holdSteps(0)).toBe(1)
    expect(holdSteps(999)).toBe(1)
    expect(holdSteps(1000)).toBe(2)
    expect(holdSteps(3400)).toBe(4)
  })
  it('is 10 seconds of film a step, either way', () => {
    const place = { startMs: 321_000, durationMs: 1_440_000 }
    expect(holdTarget({ ...place, direction: 1, steps: 4 })).toBe(361_000)
    expect(holdTarget({ ...place, direction: -1, steps: 4 })).toBe(281_000)
    expect(holdSeconds(321_000, 361_000)).toBe(40)
    expect(holdSeconds(321_000, 281_000)).toBe(-40)
  })
  it('stops at the start', () => {
    expect(holdTarget({ startMs: 25_000, durationMs: 1_440_000, direction: -1, steps: 9 })).toBe(0)
  })
  it('stops short of the end, so that holding never ends the file', () => {
    const end = 1_440_000
    const target = holdTarget({ startMs: 1_400_000, durationMs: end, direction: 1, steps: 30 })
    expect(target).toBe(end - HOLD_END_GUARD_MS)
  })
  it('a hold that begins in the last seconds goes nowhere, and never back', () => {
    const start = 1_436_000
    expect(holdTarget({ startMs: start, durationMs: 1_440_000, direction: 1, steps: 3 })).toBe(
      start,
    )
  })
  it('is not bounded forward while the length is unknown', () => {
    expect(holdTarget({ startMs: 5_000, durationMs: 0, direction: 1, steps: 2 })).toBe(25_000)
  })
})

describe('a tap under the picture of an upright window', () => {
  it('is told from one on the picture by the band it landed in', () => {
    const texts = { top: 320, bottom: 640 }
    expect(inBand(400, texts)).toBe(true)
    expect(inBand(200, texts)).toBe(false)
    expect(inBand(700, texts)).toBe(false)
    expect(inBand(700, null)).toBe(true)
  })
})

describe('the end a hold stops short of', () => {
  it('is the end of the file', () => {
    expect(holdEnd(1_440_000, null)).toBe(1_440_000)
  })
  it('is the start of the credits where the next episode starts over them', () => {
    const end = holdEnd(1_440_000, 1_320_000)
    expect(end).toBe(1_320_000)
    const target = holdTarget({ startMs: 1_200_000, durationMs: end, direction: 1, steps: 30 })
    expect(target).toBe(1_320_000 - HOLD_END_GUARD_MS)
  })
  it('is unknown while the length is', () => {
    expect(holdEnd(0, 60_000)).toBe(0)
  })
  it('is read off the credits marker of the file', () => {
    const now = { positionMs: 321_000, durationMs: 1_440_000 }
    expect(holdPlace(now, { startSec: 1_320 })).toEqual({
      positionMs: 321_000,
      durationMs: 1_320_000,
    })
    expect(holdPlace(now, null)).toEqual(now)
  })
})

describe('what a hold says it moved', () => {
  it('is signed by the way it went, and nothing moved has no sign', async () => {
    const { holdAmount } = await import('../media-player-gestures.js')
    expect(holdAmount(321_000, 361_000)).toEqual({ sign: '+', seconds: 40 })
    expect(holdAmount(321_000, 301_000)).toEqual({ sign: '-', seconds: 20 })
    expect(holdAmount(0, 0)).toEqual({ sign: '', seconds: 0 })
    expect(holdAmount(995_000, 995_000)).toEqual({ sign: '', seconds: 0 })
  })
})
