import { describe, expect, it } from 'vitest'
import { REFUSAL_LOG_KEYS_PER_SCOPE, REFUSAL_LOG_WINDOW_MS, RefusalLog } from '../refusal-log.js'

describe('RefusalLog', () => {
  it('logs one refusal once per window, then says how many were held back', () => {
    let now = 0
    const log = new RefusalLog(() => now)
    expect(log.take('node', 'a')).toBe(0)
    expect(log.take('node', 'a')).toBeNull()
    expect(log.take('node', 'a')).toBeNull()
    now = REFUSAL_LOG_WINDOW_MS
    expect(log.take('node', 'a')).toBe(2)
  })

  it('bounds the distinct names one scope can put in the log, and only that scope', () => {
    const log = new RefusalLog(() => 0)
    const logged = Array.from({ length: 500 }, (_v, i) => log.take('noisy', `name-${i}`))
    expect(logged.filter((held) => held !== null)).toHaveLength(REFUSAL_LOG_KEYS_PER_SCOPE)
    expect(log.take('other', 'name-0')).toBe(0)
  })
})
