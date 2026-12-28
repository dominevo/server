/** When a declared quota is used up and when it is free again (planning#1665). */
import { AccountQuotaSchema, type QuotaWindow } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { comeBackAt, momentFrom, observedIn } from '../quota/answer-headers.js'
import { freeAgainAt, type QuotaSlice, usedOf, withUse } from '../quota/windows.js'

const at = (iso: string): number => Date.parse(iso)
const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE

const rolling = (period: QuotaWindow['period'], limit = 10): QuotaWindow => ({
  counts: 'requests',
  period,
  limit,
  reset: { kind: 'rolling' },
})
const fixed = (
  period: 'day' | 'month',
  hour: number,
  timeZone: string,
  limit = 10,
): QuotaWindow => ({
  counts: 'requests',
  period,
  limit,
  reset: { kind: 'fixed', hour, timeZone },
})
const uses = (window: QuotaWindow, ...times: readonly number[]): readonly QuotaSlice[] =>
  times.reduce<readonly QuotaSlice[]>(
    (slices, time) => withUse(window, slices, { at: time, amount: 1 }),
    [],
  )

describe('a rolling window', () => {
  it.each([
    ['minute', MINUTE],
    ['day', DAY],
    ['month', 31 * DAY],
  ] as const)('gives a use back one %s later, never sooner', (period, length) => {
    const window = rolling(period)
    const from = at('2026-03-10T10:00:01Z')
    const slices = uses(window, from)
    expect(usedOf(window, slices, from + length)).toBe(1)
    expect(usedOf(window, slices, from + length * 1.1)).toBe(0)
  })

  it('is free again when the oldest uses leave it, not all of them', () => {
    const window = rolling('minute', 2)
    const from = at('2026-03-10T10:00:00Z')
    const slices = uses(window, from, from + 30_000)
    const free = freeAgainAt(window, slices, from + 31_000)
    expect(free).toBe(from + MINUTE + 5_000)
    expect(usedOf(window, slices, free)).toBe(1)
  })
})

describe('a fixed reset', () => {
  it('at midnight UTC', () => {
    const window = fixed('day', 0, 'UTC')
    const slices = uses(window, at('2026-03-10T23:59:00Z'))
    expect(usedOf(window, slices, at('2026-03-10T23:59:59Z'))).toBe(1)
    expect(usedOf(window, slices, at('2026-03-11T00:00:00Z'))).toBe(0)
    expect(freeAgainAt(window, slices, at('2026-03-10T23:59:59Z'))).toBe(at('2026-03-11T00:00:00Z'))
  })

  it.each([
    ['in winter', '2026-01-15T12:00:00Z', '2026-01-16T08:00:00Z'],
    ['in summer', '2026-07-15T12:00:00Z', '2026-07-16T07:00:00Z'],
    // The clocks move at 2:00 on 8 March and on 1 November 2026.
    ['over the short day', '2026-03-08T09:00:00Z', '2026-03-09T07:00:00Z'],
    ['before the short day begins', '2026-03-08T07:59:00Z', '2026-03-08T08:00:00Z'],
    ['over the long day', '2026-11-01T07:30:00Z', '2026-11-02T08:00:00Z'],
  ])('at midnight on the US Pacific coast, %s', (_name, now, next) => {
    const window = fixed('day', 0, 'America/Los_Angeles')
    expect(freeAgainAt(window, uses(window, at(now)), at(now))).toBe(at(next))
  })

  it('at an hour the short day does not have, is at the next that exists', () => {
    const window = fixed('day', 2, 'America/Los_Angeles')
    const now = at('2026-03-08T09:30:00Z')
    expect(freeAgainAt(window, uses(window, now), now)).toBe(at('2026-03-08T10:00:00Z'))
  })

  it('of a month is on the first, in that zone, over the end of a year', () => {
    const window = fixed('month', 0, 'America/Los_Angeles')
    const now = at('2027-01-01T07:00:00Z')
    expect(freeAgainAt(window, uses(window, now), now)).toBe(at('2027-01-01T08:00:00Z'))
    const later = at('2027-01-01T08:00:00Z')
    expect(freeAgainAt(window, uses(window, later), later)).toBe(at('2027-02-01T08:00:00Z'))
  })

  it('needs a time zone that exists', () => {
    const quota = (timeZone: string): unknown => ({
      freeOnly: true,
      windows: [fixed('day', 0, timeZone)],
    })
    expect(AccountQuotaSchema.safeParse(quota('Europe/Rome')).success).toBe(true)
    expect(AccountQuotaSchema.safeParse(quota('Mars/Olympus')).success).toBe(false)
  })
})

describe('what an answer says', () => {
  const now = at('2026-03-10T10:00:00Z')

  it.each([
    ['59.2', now + 59_200],
    ['1m26.4s', now + 86_400],
    ['120ms', now + 120],
    ['2h', now + 2 * 60 * MINUTE],
    [String((now + 90_000) / 1000), now + 90_000],
    [String(now + 90_000), now + 90_000],
    ['2026-03-10T10:05:00Z', now + 5 * MINUTE],
    ['Tue, 10 Mar 2026 10:01:00 GMT', now + MINUTE],
    ['soon', null],
    ['', null],
    // Past, or later than any quota turns.
    ['2026-03-10T09:00:00Z', null],
    ['99999999', null],
  ])('a time written %j', (raw, expected) => {
    expect(momentFrom(raw, now)).toBe(expected)
  })

  it('is read by the name of the header, whoever sent it', () => {
    expect(
      observedIn(
        {
          'x-ratelimit-limit-requests': '1000',
          'x-ratelimit-remaining-requests': '999',
          'x-ratelimit-reset-requests': '2m',
          'x-ratelimit-remaining-tokens': '0',
          'vendor-ratelimit-tokens-limit': '8000',
          'content-type': 'text/plain',
        },
        now,
      ),
    ).toEqual([
      {
        name: 'requests',
        counts: 'requests',
        limit: 1000,
        remaining: 999,
        resetsAt: now + 2 * MINUTE,
        at: now,
      },
      { name: 'tokens', counts: 'tokens', limit: 8000, remaining: 0, resetsAt: null, at: now },
    ])
    expect(
      observedIn({ 'X-RateLimit-Limit': '50', 'X-RateLimit-Remaining': '0' }, now),
    ).toMatchObject([{ name: 'requests', limit: 50, remaining: 0 }])
    expect(observedIn({ 'retry-after': '3', date: 'x' }, now)).toEqual([])
  })

  it('a refusal says when to come back: its own word, then the figure that is used up, else nothing', () => {
    const resets = {
      'x-ratelimit-remaining-requests': '0',
      'x-ratelimit-reset-requests': '1h',
      'x-ratelimit-remaining-tokens': '12',
      'x-ratelimit-reset-tokens': '3h',
    }
    expect(comeBackAt({ ...resets, 'Retry-After': '30' }, now)).toBe(now + 30_000)
    expect(comeBackAt({ ...resets, 'retry-after-ms': '1500' }, now)).toBe(now + 1500)
    expect(comeBackAt(resets, now)).toBe(now + 60 * MINUTE)
    expect(comeBackAt({ 'content-type': 'x' }, now)).toBeNull()
  })
})
