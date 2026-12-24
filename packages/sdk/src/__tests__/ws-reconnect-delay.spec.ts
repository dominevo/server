/** The pace at which the socket client looks for a hub that went away. */
import { describe, expect, it } from 'vitest'
import { wsReconnectDelayMs } from '../ws-reconnect-delay.js'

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
