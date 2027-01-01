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
import { appStateListeners } from './host-stubs/react-native.js'

const LENGTH = 1_440_000

interface ProbeOptions {
  readonly pointer?: boolean
  readonly startMs?: number
  /** Nothing can be sought yet. */
  readonly unloaded?: boolean
  /** The owner's word; yes unless a spec says no. */
  readonly allowed?: boolean
  /** The title that plays. */
  readonly owner?: string
}

interface Seen {
  hold: PlayerHold | null
  sought: number[]
  /** Every hold that ended, and whether the film was sent somewhere. */
  ended: boolean[]
  taps: number
  seeks: number
  volume: number | null
}

function mount(first: ProbeOptions = {}) {
  let options = first
  const seen: Seen = { hold: null, sought: [], ended: [], taps: 0, seeks: 0, volume: null }
  const Probe = () => {
    const hold = usePlayerHold({
      place: () =>
        options.unloaded === true
          ? null
          : { positionMs: options.startMs ?? 321_000, durationMs: LENGTH },
      onRelease: (ms) => seen.sought.push(ms),
      allowed: options.allowed ?? true,
      owner: options.owner ?? 'e1',
      onEnded: (sought) => seen.ended.push(sought),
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
  const view = render(createElement(Probe))
  const pan = fakeHost.panResponders.at(-1)
  return {
    seen,
    /** The owner changes its mind, or another title plays. */
    now: (next: ProbeOptions) =>
      act(() => {
        options = { ...options, ...next }
        view.rerender(createElement(Probe))
      }),
    again: () => act(() => view.rerender(createElement(Probe))),
    /** Lets an answer that was asked for (the device volume) arrive. */
    settle: () => act(async () => undefined),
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

  it('a swipe recognised before the tap slop is no hold, and its bar goes after the finger', async () => {
    const finger = mount()
    finger.down(380)
    finger.move(0, -9)
    await finger.settle()
    finger.move(0, -9.5)
    expect(finger.seen.volume).not.toBeNull()
    finger.wait(HOLD_DELAY_MS * 2)
    expect(finger.seen.hold).toBeNull()
    finger.up()
    finger.wait(2_000)
    expect(finger.seen.volume).toBeNull()
    expect(finger.seen.sought).toEqual([])
  })
})

describe('the owner of a hold', () => {
  beforeEach(() => {
    resetFakeHost()
    appStateListeners.clear()
    vi.useFakeTimers()
  })
  afterEach(() => {
    cleanup()
    vi.useRealTimers()
  })
  const held = (options: ProbeOptions = {}) => {
    const finger = mount(options)
    finger.down(330)
    finger.wait(HOLD_DELAY_MS + 2_000)
    expect(finger.seen.hold).not.toBeNull()
    return finger
  }
  const over = (finger: ReturnType<typeof mount>): void => {
    expect(finger.seen.hold).toBeNull()
    expect(finger.seen.sought).toEqual([])
    expect(finger.seen.ended).toEqual([false])
    expect(vi.getTimerCount()).toBe(0)
    // the finger leaves afterwards: nothing is sought then either
    finger.up()
    expect(finger.seen.sought).toEqual([])
    expect(finger.seen.ended).toEqual([false])
  }

  it('says when a hold ended, and whether the film was sent somewhere', () => {
    const finger = held()
    finger.up()
    expect(finger.seen.ended).toEqual([true])
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends it where the film is when it says no (a refusal, a lock, a wide window)', () => {
    const finger = held()
    finger.now({ allowed: false })
    over(finger)
  })

  it('starts none while it says no', () => {
    const finger = mount({ allowed: false })
    finger.down(330)
    finger.wait(HOLD_DELAY_MS * 2)
    expect(finger.seen.hold).toBeNull()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('ends it when another title plays', () => {
    const finger = held()
    finger.now({ owner: 'e2' })
    over(finger)
  })

  it('ends it when another page covers the player', () => {
    const finger = held()
    fakeHost.focused = false
    finger.again()
    over(finger)
  })

  it('ends it when the app goes out of sight', () => {
    const finger = held()
    act(() => {
      for (const tell of appStateListeners) tell('background')
    })
    over(finger)
  })

  it('leaves no clock behind when the player goes away', () => {
    held()
    cleanup()
    expect(vi.getTimerCount()).toBe(0)
  })
})
