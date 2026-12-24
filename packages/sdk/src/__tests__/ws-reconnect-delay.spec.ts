/** The pace at which the socket client looks for a hub that went away. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ReconnectPace, wsReconnectDelayMs } from '../ws-reconnect-delay.js'

const INITIAL_MS = 2_000
const MAX_MS = 30_000
const COMMAND_SEND_LIMIT_MS = 5_000

function waits(count: number): number[] {
  return Array.from({ length: count }, (_, index) => wsReconnectDelayMs(index, INITIAL_MS, MAX_MS))
}

/** When each attempt is made, counted from the close. */
function attemptTimes(count: number): number[] {
  let elapsed = 0
  return waits(count).map((wait) => (elapsed += wait))
}

describe('wsReconnectDelayMs', () => {
  it('finds a hub back within 4 s while a command given at the drop may still be sent', () => {
    const times = attemptTimes(10)
    for (let backAt = 0; backAt <= 4_000; backAt += 100) {
      const found = times.find((time) => time >= backAt) ?? Number.POSITIVE_INFINITY
      expect(found, `hub back at ${backAt} ms`).toBeLessThan(COMMAND_SEND_LIMIT_MS)
    }
  })

  it('then backs off to the maximum, as before', () => {
    expect(waits(10).slice(5)).toEqual([4_000, 8_000, 16_000, MAX_MS, MAX_MS])
  })

  it('never waits longer than the maximum', () => {
    expect(wsReconnectDelayMs(0, INITIAL_MS, 20)).toBe(20)
  })
})

describe('ReconnectPace', () => {
  const QUICK_MS = 900

  beforeEach(() => vi.useFakeTimers({ toFake: ['Date'] }))
  afterEach(() => vi.useRealTimers())

  function socket(pace: ReconnectPace, livedMs: number): void {
    pace.opened()
    vi.setSystemTime(Date.now() + livedMs)
    pace.closed()
  }

  /** The wait before the first attempt after each of `count` sockets that lived `livedMs`. */
  function firstWaits(pace: ReconnectPace, count: number, livedMs: number): number[] {
    return Array.from({ length: count }, () => {
      socket(pace, livedMs)
      return pace.delayMs(0)
    })
  }

  it('backs off from a hub that closes every socket at once', () => {
    const pace = new ReconnectPace(INITIAL_MS, MAX_MS)
    expect(firstWaits(pace, 9, 50)).toEqual([
      QUICK_MS,
      QUICK_MS,
      QUICK_MS,
      QUICK_MS,
      4_000,
      8_000,
      16_000,
      MAX_MS,
      MAX_MS,
    ])
  })

  it('is quick again after a socket that lived', () => {
    const pace = new ReconnectPace(INITIAL_MS, MAX_MS)
    firstWaits(pace, 9, 50)
    socket(pace, 10_000)
    expect([0, 1, 2, 3, 4].map((index) => pace.delayMs(index))).toEqual(
      Array.from({ length: 5 }, () => QUICK_MS),
    )
  })

  it('a refused attempt, which never opened, does not count', () => {
    const pace = new ReconnectPace(INITIAL_MS, MAX_MS)
    socket(pace, 60_000)
    for (let index = 0; index < 9; index += 1) pace.closed()
    expect(pace.delayMs(0)).toBe(QUICK_MS)
  })
})
