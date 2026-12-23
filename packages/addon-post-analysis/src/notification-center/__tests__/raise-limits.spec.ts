/**
 * planning#1504: how many rows one addon may queue.
 *
 * Disarm: drop any one of the four checks in `NcRaiseLimits.check` and the test named after it
 * fails; count a held row at its queue time -> "the day its rows are DUE in" fails; judge the day
 * around the new row instead of the one that ends at it -> "the day that ENDS when it is due"
 * fails; answer a day after the first counted row, blind to the rows due meanwhile -> "when to try
 * again" fails.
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
const HOUR_MS = 3_600_000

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
    const later = T0 + HOUR_MS
    for (let index = 0; index < RAISE_TARGET_DAY_MAX; index += 1) {
      expect(limits.check('agenda', 'phone', T0, 0, later)).toEqual({ ok: true })
      limits.count('agenda', 'phone', T0, later)
      limits.settle('agenda', 'phone', later, true)
    }
    expect(limits.check('agenda', 'phone', T0 + 1, 0, later)).toMatchObject({ limit: 'target-day' })
    expect(limits.check('agenda', 'phone', later + 1, 0)).toMatchObject({ limit: 'target-day' })
    // The windows never saw the held rows: another target is open for a row that leaves now.
    expect(limits.check('agenda', 'tablet', T0 + 1, 0)).toEqual({ ok: true })
    expect(limits.check('agenda', 'tablet', T0 + 1, RAISE_PENDING_MAX, later)).toMatchObject({
      limit: 'pending',
    })
  })

  it('the day of a target is the day its rows are DUE in, not the one they were queued in', () => {
    const limits = new NcRaiseLimits()
    const tomorrow = T0 + RAISE_DAY_MS
    for (let index = 0; index < RAISE_TARGET_DAY_MAX; index += 1) {
      limits.count('agenda', 'phone', T0, tomorrow + index)
      limits.settle('agenda', 'phone', tomorrow + index, true)
    }
    // What leaves now is a day before them.
    expect(limits.check('agenda', 'phone', T0, 0)).toEqual({ ok: true })
    // One more due beside them is one too many, whenever it is asked for: before they are due,
    // and once they were queued more than a day ago.
    for (const now of [T0 + 1, tomorrow - 1]) {
      expect(limits.check('agenda', 'phone', now, 0, tomorrow + HOUR_MS)).toEqual({
        ok: false,
        limit: 'target-day',
        retryAfterMs: tomorrow + RAISE_DAY_MS - now,
        count: RAISE_TARGET_DAY_MAX,
      })
    }
    // A day before the first and a day after it are both outside.
    expect(limits.check('agenda', 'phone', T0, 0, tomorrow + RAISE_DAY_MS)).toEqual({ ok: true })
    expect(limits.check('agenda', 'phone', tomorrow + RAISE_DAY_MS, 0)).toEqual({ ok: true })
  })

  it('a row is judged on the day that ENDS when it is due, never on rows due after it', () => {
    const limits = new NcRaiseLimits()
    const later = T0 + 23 * HOUR_MS
    for (let index = 0; index < RAISE_TARGET_DAY_MAX; index += 1) {
      limits.count('agenda', 'phone', T0, later)
      limits.settle('agenda', 'phone', later, true)
    }
    // Rows due later do not hold back what is due before them.
    expect(limits.check('agenda', 'phone', T0, 0)).toEqual({ ok: true })
    expect(limits.check('agenda', 'phone', T0, 0, later - 1)).toEqual({ ok: true })
    // Both edges of the day that ends at the new row: due at the same moment is inside it, and
    // so is one millisecond less than a day later; exactly a day later is outside.
    const refused = {
      ok: false,
      limit: 'target-day',
      retryAfterMs: later + RAISE_DAY_MS - T0,
      count: RAISE_TARGET_DAY_MAX,
    }
    expect(limits.check('agenda', 'phone', T0, 0, later)).toEqual(refused)
    expect(limits.check('agenda', 'phone', T0, 0, later + RAISE_DAY_MS - 1)).toEqual(refused)
    expect(limits.check('agenda', 'phone', T0, 0, later + RAISE_DAY_MS)).toEqual({ ok: true })
  })

  it('when to try again counts the rows that come due meanwhile', () => {
    const limits = new NcRaiseLimits()
    const queue = (due: number, rows: number) => {
      for (let index = 0; index < rows; index += 1) {
        limits.count('agenda', 'phone', T0, due)
        limits.settle('agenda', 'phone', due, true)
      }
    }
    // A full day due now, and a second one due twelve hours later (raised before the first).
    queue(T0 + 12 * HOUR_MS, RAISE_TARGET_DAY_MAX)
    queue(T0, RAISE_TARGET_DAY_MAX)
    const verdict = limits.check('agenda', 'phone', T0, 0)
    // A day from now the first day is over and the second one is inside the day that ends then.
    expect(verdict).toMatchObject({ limit: 'target-day', retryAfterMs: 36 * HOUR_MS })
    expect(limits.check('agenda', 'phone', T0 + 36 * HOUR_MS - 1, 0)).toMatchObject({ ok: false })
    expect(limits.check('agenda', 'phone', T0 + 36 * HOUR_MS, 0)).toEqual({ ok: true })
  })

  it('a row that was not stored gives back the place of the moment it was due', () => {
    const limits = new NcRaiseLimits()
    const later = T0 + HOUR_MS
    for (let index = 0; index < RAISE_TARGET_DAY_MAX; index += 1) {
      limits.count('agenda', 'phone', T0, later)
      limits.settle('agenda', 'phone', later, index > 0)
    }
    expect(limits.check('agenda', 'phone', T0, 0, later)).toEqual({ ok: true })
  })

  it('a held row is seeded as held, in the day it is due in', () => {
    const limits = new NcRaiseLimits()
    limits.seed(
      'agenda',
      Array.from({ length: RAISE_ADDON_WINDOW_MAX }, () => ({
        targetId: 'phone',
        at: T0,
        notBefore: T0 + HOUR_MS,
      })),
      T0,
    )
    expect(limits.check('agenda', 'phone', T0 + 1, 0)).toEqual({ ok: true })
    // Queued more than a day ago, due less than a day ago: still in the day of what leaves now.
    limits.seed(
      'agenda',
      Array.from({ length: RAISE_TARGET_DAY_MAX }, () => ({
        targetId: 'phone',
        at: T0 - 30 * HOUR_MS,
        notBefore: T0 - 10 * HOUR_MS,
      })),
      T0,
    )
    expect(limits.check('agenda', 'phone', T0, 0)).toMatchObject({
      limit: 'target-day',
      retryAfterMs: 14 * HOUR_MS,
    })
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
