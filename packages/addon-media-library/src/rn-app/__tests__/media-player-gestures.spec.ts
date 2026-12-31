import { describe, expect, it, vi } from 'vitest'
import {
  brightnessSpan,
  createTapResolver,
  DOUBLE_TAP_MS,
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
