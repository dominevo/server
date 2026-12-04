import { describe, expect, it, vi } from 'vitest'
import {
  createTapResolver,
  DOUBLE_TAP_MS,
  isVolumeGesture,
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

describe('volume swipe', () => {
  it('starts only on the right half and when the move is mostly vertical', () => {
    expect(isVolumeGesture(250, 400, 2, -30)).toBe(true)
    expect(isVolumeGesture(100, 400, 2, -30)).toBe(false)
    expect(isVolumeGesture(250, 400, 40, -30)).toBe(false)
    expect(isVolumeGesture(250, 400, 0, -3)).toBe(false)
  })
  it('swiping up raises, down lowers, and the level stays within 0..1', () => {
    expect(volumeAfterDrag(0.5, -100, 400)).toBeCloseTo(0.75)
    expect(volumeAfterDrag(0.5, 100, 400)).toBeCloseTo(0.25)
    expect(volumeAfterDrag(0.9, -400, 400)).toBe(1)
    expect(volumeAfterDrag(0.1, 400, 400)).toBe(0)
  })
})
