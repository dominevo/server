/** How often keys may be tried: one at a time, per person and for the whole hub. */
import { describe, expect, it } from 'vitest'
import { HUB_LIMITS, KeyTries, PERSON_LIMITS } from '../own/key-tries.js'

const MINUTE = 60_000

function tryOnce(tries: KeyTries, userId: string): number {
  const turn = tries.begin(userId)
  if (turn.kind === 'wait') return turn.retryAfterMs
  turn.done()
  return 0
}

describe('KeyTries', () => {
  it('one try of a person at a time; another person is not held up', () => {
    const tries = new KeyTries(() => 0)
    const first = tries.begin('anna')
    expect(tries.begin('anna').kind).toBe('wait')
    expect(tries.begin('marco').kind).toBe('go')
    if (first.kind === 'go') first.done()
    expect(tries.begin('anna').kind).toBe('go')
  })

  it('after five in ten minutes says how long, and opens again then', () => {
    let now = 0
    const tries = new KeyTries(() => now)
    for (let i = 0; i < 5; i++) {
      expect(tryOnce(tries, 'anna')).toBe(0)
      now += MINUTE
    }
    expect(tryOnce(tries, 'anna')).toBe(5 * MINUTE)
    expect(tryOnce(tries, 'marco')).toBe(0)
    now = 10 * MINUTE
    expect(tryOnce(tries, 'anna')).toBe(0)
  })

  it('no more than thirty a day for one person', () => {
    let now = 0
    const tries = new KeyTries(() => now)
    for (let i = 0; i < 30; i++) {
      expect(tryOnce(tries, 'anna')).toBe(0)
      now += 10 * MINUTE
    }
    expect(tryOnce(tries, 'anna')).toBeGreaterThan(10 * MINUTE)
    expect(PERSON_LIMITS).toHaveLength(2)
  })

  it('the whole hub has its own bound, however many people try', () => {
    const tries = new KeyTries(() => 0)
    const [short] = HUB_LIMITS
    for (let i = 0; i < (short?.tries ?? 0); i++) expect(tryOnce(tries, `p${i}`)).toBe(0)
    expect(tryOnce(tries, 'somebody else')).toBe(10 * MINUTE)
  })
})
