/** Lets the question a press has just opened settle, on the real clock: no waiting, no fake timers. */
import { vi } from 'vitest'
import { REQUEST_SETTLE_MS } from '../parts/confirm-request'

const realNow = performance.now.bind(performance)
let ahead = 0

export function settlePrompt(): void {
  ahead += REQUEST_SETTLE_MS + 1
  vi.spyOn(performance, 'now').mockImplementation(() => realNow() + ahead)
}
