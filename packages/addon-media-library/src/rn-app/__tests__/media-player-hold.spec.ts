// @vitest-environment jsdom
/**
 * A finger held on a side of the picture (planning#1810): the target moves while it is held and
 * the film is sought once, on release; a tap, a drag and a pointer are not a hold.
 */
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, cleanup, render } from '@testing-library/react'
import { DOUBLE_TAP_MS, HOLD_DELAY_MS } from '../media-player-gestures.js'
import { usePlayerGestures } from '../use-player-gestures.js'
import { usePlayerHold, type PlayerHold } from '../use-player-hold.js'
import { fakeHost, resetFakeHost } from './host-stubs/fake-host.js'

const LENGTH = 1_440_000

interface ProbeOptions {
  readonly pointer?: boolean
  readonly startMs?: number
  /** Nothing can be sought yet. */
  readonly unloaded?: boolean
}

interface Seen {
  hold: PlayerHold | null
  sought: number[]
  taps: number
  seeks: number
  volume: number | null
}

function mount(options: ProbeOptions = {}) {
  const seen: Seen = { hold: null, sought: [], taps: 0, seeks: 0, volume: null }
  const Probe = () => {
    const hold = usePlayerHold({
      place: () =>
        options.unloaded === true
          ? null
          : { positionMs: options.startMs ?? 321_000, durationMs: LENGTH },
      onRelease: (ms) => seen.sought.push(ms),
    })
    const g = usePlayerGestures({
      enabled: true,
      onSingle: () => {
        seen.taps += 1
      },
      onSeek: () => {
        seen.seeks += 1
      },
      onDouble: options.pointer === true ? () => undefined : undefined,
      insets: { top: 0, right: 0, left: 0 },
      barHeight: 0,
      brightness: {
        enabled: false,
        begin: () => undefined,
        move: () => undefined,
        end: () => undefined,
      },
      hold,
      band: { top: 100, bottom: 320 },
    })
    seen.hold = hold.hold
    seen.volume = g.volume
    return createElement('div', {
      ref: () => g.onLayout({ nativeEvent: { layout: { x: 0, y: 0, width: 390, height: 844 } } }),
    })
  }
  render(createElement(Probe))
  const pan = fakeHost.panResponders.at(-1)
  return {
    seen,
    down: (x: number, y = 200) =>
      act(() => pan?.onPanResponderGrant?.({ nativeEvent: { locationX: x, locationY: y } })),
    move: (dx: number, dy: number) => act(() => pan?.onPanResponderMove?.({}, { dx, dy })),
    up: () => act(() => pan?.onPanResponderRelease?.({}, { dx: 0, dy: 0 })),
    taken: () => act(() => pan?.onPanResponderTerminate?.()),
    wait: (ms: number) => act(() => vi.advanceTimersByTime(ms)),
  }
}

describe('a finger held on a side of the picture', () => {
  beforeEach(() => {
    resetFakeHost()
    vi.useFakeTimers()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })

  it('moves a target 10 seconds for each second held and seeks once, on release', () => {
    const finger = mount()
    finger.down(330)
    finger.wait(HOLD_DELAY_MS - 1)
    expect(finger.seen.hold).toBeNull()
    finger.wait(1)
    expect(finger.seen.hold).toMatchObject({ direction: 1, targetMs: 331_000 })
    finger.wait(3_000)
    expect(finger.seen.hold?.targetMs).toBe(361_000)
    expect(finger.seen.sought).toEqual([])
    finger.up()
    expect(finger.seen.hold).toBeNull()
    expect(finger.seen.sought).toEqual([361_000])
    finger.wait(DOUBLE_TAP_MS * 2)
    expect(finger.seen.taps).toBe(0)
    expect(finger.seen.seeks).toBe(0)
  })

  it('goes back on the left third, and stops at the start', () => {
    const finger = mount({ startMs: 15_000 })
    finger.down(60)
    finger.wait(HOLD_DELAY_MS + 5_000)
    expect(finger.seen.hold).toMatchObject({ direction: -1, targetMs: 0 })
    finger.up()
    expect(finger.seen.sought).toEqual([0])
  })

  it('a finger that wanders while it holds changes nothing else', () => {
    const finger = mount()
    finger.down(380)
    finger.wait(HOLD_DELAY_MS)
    finger.move(0, -120)
    expect(finger.seen.volume).toBeNull()
    expect(finger.seen.hold).not.toBeNull()
  })

  it('a tap is a tap: lifted before the delay, nothing is held or sought', () => {
    const finger = mount()
    finger.down(330)
    finger.wait(120)
    finger.up()
    finger.wait(HOLD_DELAY_MS * 3)
    expect(finger.seen.hold).toBeNull()
    expect(finger.seen.sought).toEqual([])
    expect(finger.seen.taps).toBe(1)
  })

  it('a finger that moves first is a drag, not a hold', () => {
    const finger = mount()
    finger.down(330)
    finger.move(0, -40)
    finger.wait(HOLD_DELAY_MS * 2)
    expect(finger.seen.hold).toBeNull()
  })

  it('the system taking the finger leaves the film where it was', () => {
    const finger = mount()
    finger.down(330)
    finger.wait(HOLD_DELAY_MS + 2_000)
    finger.taken()
    expect(finger.seen.hold).toBeNull()
    expect(finger.seen.sought).toEqual([])
  })

  it('never starts beside the picture, in its middle, or with a pointer', () => {
    const under = mount()
    under.down(330, 500)
    under.wait(HOLD_DELAY_MS * 2)
    expect(under.seen.hold).toBeNull()
    cleanup()
    const middle = mount()
    middle.down(195)
    middle.wait(HOLD_DELAY_MS * 2)
    expect(middle.seen.hold).toBeNull()
    cleanup()
    const mouse = mount({ pointer: true })
    mouse.down(330)
    mouse.wait(HOLD_DELAY_MS * 2)
    expect(mouse.seen.hold).toBeNull()
  })

  it('does not start while nothing can be sought', () => {
    const finger = mount({ unloaded: true })
    finger.down(330)
    finger.wait(HOLD_DELAY_MS * 2)
    expect(finger.seen.hold).toBeNull()
    finger.up()
    expect(finger.seen.sought).toEqual([])
  })
})
