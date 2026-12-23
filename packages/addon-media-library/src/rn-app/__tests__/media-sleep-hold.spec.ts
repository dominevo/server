import { describe, expect, it } from 'vitest'
import {
  handOver,
  holdTimer,
  NO_HOLD,
  releaseHold,
  sleepHold,
  timerFor,
} from '../media-sleep-hold.js'
import { SLEEP_OFF, type SleepTimer } from '../media-sleep-timer.js'

const CLOCK: SleepTimer = { kind: 'at', atMs: 5_000 }
const END: SleepTimer = { kind: 'end' }

describe('who holds the sleep timer', () => {
  it('a timer belongs to the title it was set on, and to no other', () => {
    const hold = holdTimer('e1', CLOCK)
    expect(timerFor(hold, 'e1')).toEqual(CLOCK)
    expect(timerFor(hold, 'e2')).toEqual(SLEEP_OFF)
    expect(holdTimer('e1', SLEEP_OFF)).toBe(NO_HOLD)
  })
  it('the next episode takes a clock timer over: it still stops at the same moment', () => {
    const next = handOver(holdTimer('e1', CLOCK), 'e1', 'e2')
    expect(timerFor(next, 'e2')).toEqual(CLOCK)
    expect(timerFor(next, 'e1')).toEqual(SLEEP_OFF)
  })
  it('"the end of this episode" is about the episode that played: it is not handed over', () => {
    expect(handOver(holdTimer('e1', END), 'e1', 'e2')).toBe(NO_HOLD)
  })
  it('a player that does not hold the timer hands nothing over and releases nothing', () => {
    const hold = holdTimer('e2', CLOCK)
    expect(handOver(hold, 'e1', 'e3')).toBe(hold)
    expect(releaseHold(hold, 'e1')).toBe(hold)
  })
  it('closing the player drops its timer; the old player closing after a hand-over does not', () => {
    expect(releaseHold(holdTimer('e1', CLOCK), 'e1')).toBe(NO_HOLD)
    const handed = handOver(holdTimer('e1', CLOCK), 'e1', 'e2')
    expect(releaseHold(handed, 'e1')).toBe(handed)
  })
  it('the shared holder tells its listeners, and only of a change', () => {
    let told = 0
    const stop = sleepHold.subscribe(() => {
      told += 1
    })
    sleepHold.set('e1', CLOCK)
    sleepHold.release('other')
    sleepHold.handOver('e1', 'e2')
    expect(timerFor(sleepHold.get(), 'e2')).toEqual(CLOCK)
    sleepHold.release('e2')
    stop()
    sleepHold.set('e1', CLOCK)
    sleepHold.release('e1')
    expect(told).toBe(3)
    expect(sleepHold.get()).toBe(NO_HOLD)
  })
})
