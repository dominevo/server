/**
 * The send limiter of a group: a burst, then one more per refill.
 *
 * Disarm: let `admit` always return allowed -> the refusal case fails.
 */
import { describe, expect, it } from 'vitest'
import { GROUP_SEND_BURST, GroupSendLimiter } from '../group-send-limiter.js'

describe('GroupSendLimiter', () => {
  it('allows the burst, refuses the next and says when to retry', () => {
    const limiter = new GroupSendLimiter({ burst: 2, refillMs: 1_000 })
    expect(limiter.admit('g', 0).allowed).toBe(true)
    expect(limiter.admit('g', 0).allowed).toBe(true)
    expect(limiter.admit('g', 0)).toEqual({ allowed: false, retryAfterMs: 1_000 })
  })

  it('refills over time and keeps keys apart; forget gives the burst back', () => {
    const limiter = new GroupSendLimiter({ burst: 1, refillMs: 1_000 })
    limiter.admit('a', 0)
    expect(limiter.admit('a', 500).allowed).toBe(false)
    expect(limiter.admit('a', 1_000).allowed).toBe(true)
    expect(limiter.admit('b', 1_000).allowed).toBe(true)
    limiter.forget('a')
    expect(limiter.admit('a', 1_000).allowed).toBe(true)
  })

  it('defaults to the bucket burst', () => {
    const limiter = new GroupSendLimiter()
    for (let i = 0; i < GROUP_SEND_BURST; i++) expect(limiter.admit('g', 0).allowed).toBe(true)
    expect(limiter.admit('g', 0).allowed).toBe(false)
  })
})
