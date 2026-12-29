import { vi } from 'vitest'
import { REQUEST_SETTLE_MS } from '../parts/confirm-request'

const realNow = performance.now.bind(performance)
let ahead = 0

/** Holds the clock, so that a second press is a quick one however busy the machine is. */
export function holdClock(): void {
  const held = realNow() + ahead
  vi.spyOn(performance, 'now').mockImplementation(() => held)
}

/** Lets the question a press has just opened settle: no waiting, no fake timers. */
export function settlePrompt(): void {
  ahead += REQUEST_SETTLE_MS + 1
  vi.spyOn(performance, 'now').mockImplementation(() => realNow() + ahead)
}
