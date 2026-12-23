/**
 * planning#1504: how many rows one addon may queue.
 *
 * Disarm: drop any one of the four checks in `NcRaiseLimits.check` and the test named after it fails.
 */
import { describe, expect, it } from 'vitest'
import {
  NcRaiseLimits,
  RAISE_ADDON_WINDOW_MAX,
  RAISE_DAY_MS,
  RAISE_PENDING_MAX,
  RAISE_PENDING_RETRY_MS,
  RAISE_TARGET_DAY_MAX,
  RAISE_WINDOW_MS,
} from '../raise/limits.js'

const T0 = 10_000_000

describe('the raise limits', () => {
  it('caps one addon over every target in the window', () => {
    const limits = new NcRaiseLimits()
    for (let index = 0; index < RAISE_ADDON_WINDOW_MAX; index += 1) {
      expect(limits.check('agenda', `t${index}`, T0 + index, 0)).toEqual({ ok: true })
      limits.count('agenda', `t${index}`, T0 + index)
    }
    expect(limits.check('agenda', 'fresh', T0 + 100, 0)).toEqual({
      ok: false,
      limit: 'addon-window',
      retryAfterMs: RAISE_WINDOW_MS - 100,
      count: RAISE_ADDON_WINDOW_MAX,
    })
    // Another addon has its own allowance.
    expect(limits.check('weather', 'fresh', T0 + 100, 0)).toEqual({ ok: true })
    expect(limits.check('agenda', 'fresh', T0 + RAISE_WINDOW_MS + 1, 0)).toEqual({ ok: true })
  })

  it('caps one target over the day', () => {
    const limits = new NcRaiseLimits()
    const step = RAISE_WINDOW_MS
    limits.seed(
      'agenda',
      Array.from({ length: RAISE_TARGET_DAY_MAX }, (_, index) => ({
        targetId: 'phone',
        at: T0 + index * step,
      })),
      T0 + RAISE_TARGET_DAY_MAX * step,
    )
    const now = T0 + (RAISE_TARGET_DAY_MAX + 1) * step
    expect(limits.check('agenda', 'phone', now, 0)).toEqual({
      ok: false,
      limit: 'target-day',
      retryAfterMs: T0 + RAISE_DAY_MS - now,
      count: RAISE_TARGET_DAY_MAX,
    })
    expect(limits.check('agenda', 'tablet', now, 0)).toEqual({ ok: true })
  })

  it('caps the rows of one addon that are waiting', () => {
    const limits = new NcRaiseLimits()
    limits.seed('agenda', [], T0)
    expect(limits.check('agenda', 'phone', T0, RAISE_PENDING_MAX - 1)).toEqual({ ok: true })
    expect(limits.check('agenda', 'phone', T0, RAISE_PENDING_MAX)).toEqual({
      ok: false,
      limit: 'pending',
      retryAfterMs: RAISE_PENDING_RETRY_MS,
      count: RAISE_PENDING_MAX,
    })
  })

  it('reports one refusal per window', () => {
    const limits = new NcRaiseLimits()
    limits.seed('agenda', [], T0)
    expect(limits.shouldReport('agenda', T0)).toBe(true)
    expect(limits.shouldReport('agenda', T0 + 1)).toBe(false)
    expect(limits.shouldReport('agenda', T0 + RAISE_WINDOW_MS)).toBe(true)
  })

  it('a row held for later is outside both windows, inside the day and the waiting cap', () => {
    const limits = new NcRaiseLimits()
    for (let index = 0; index < RAISE_TARGET_DAY_MAX; index += 1) {
      expect(limits.check('agenda', 'phone', T0, 0, true)).toEqual({ ok: true })
      limits.count('agenda', 'phone', T0, true)
      limits.settle('agenda', 'phone', T0, true)
    }
    expect(limits.check('agenda', 'phone', T0 + 1, 0, true)).toMatchObject({ limit: 'target-day' })
    expect(limits.check('agenda', 'phone', T0 + 1, 0)).toMatchObject({ limit: 'target-day' })
    // The windows never saw the held rows: another target is open for a row that leaves now.
    expect(limits.check('agenda', 'tablet', T0 + 1, 0)).toEqual({ ok: true })
    expect(limits.check('agenda', 'tablet', T0 + 1, RAISE_PENDING_MAX, true)).toMatchObject({
      limit: 'pending',
    })
  })

  it('a held row is seeded as held', () => {
    const limits = new NcRaiseLimits()
    limits.seed(
      'agenda',
      Array.from({ length: RAISE_ADDON_WINDOW_MAX }, () => ({
        targetId: 'phone',
        at: T0,
        held: true,
      })),
      T0,
    )
    expect(limits.check('agenda', 'phone', T0 + 1, 0)).toEqual({ ok: true })
  })

  it('a place is taken before the row is stored, and given back when it was not', () => {
    const limits = new NcRaiseLimits()
    for (let index = 0; index < RAISE_ADDON_WINDOW_MAX - 1; index += 1) {
      limits.count('agenda', `t${index}`, T0)
      limits.settle('agenda', `t${index}`, T0, true)
    }
    limits.count('agenda', 'phone', T0)
    expect(limits.check('agenda', 'tablet', T0, 0)).toMatchObject({ limit: 'addon-window' })
    limits.settle('agenda', 'phone', T0, false)
    expect(limits.check('agenda', 'tablet', T0, 0)).toEqual({ ok: true })
  })

  it('a row being stored counts as waiting until its write ends', () => {
    const limits = new NcRaiseLimits()
    limits.count('agenda', 'phone', T0)
    expect(limits.check('agenda', 'phone', T0, RAISE_PENDING_MAX - 1)).toMatchObject({
      limit: 'pending',
    })
    limits.settle('agenda', 'phone', T0, true)
    expect(limits.check('agenda', 'phone', T0, RAISE_PENDING_MAX - 1)).toEqual({ ok: true })
  })
})
