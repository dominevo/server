/**
 * A snooze that silences ONE value of an addon event's payload ("series X for 24 h",
 * planning#859). Exact match, case-insensitive, AND across keys; only an addon-event
 * subject can match, and a filtered window is narrower than an unfiltered one.
 */
import { NcSnoozeInputSchema, type NcSnooze, type NcSnoozeSuppressed } from '@dominevo/types'
import { describe, expect, it } from 'vitest'
import { buildSnoozeDigest } from '../snooze-digest.js'
import { activeSnoozeFor, type SnoozeQuery } from '../snooze-policy.js'
import { NcTextCatalog } from '../text-catalog.js'

const NOW = 1_800_000_000_000
const HOUR = 3_600_000

function win(over: Partial<NcSnooze> = {}): NcSnooze {
  return {
    id: 's1',
    userId: 'alice',
    scope: 'all',
    startedAt: NOW - HOUR,
    expiresAt: NOW + HOUR,
    global: false,
    summary: true,
    payloadMatch: { series: 'X' },
    ...over,
  }
}

function q(over: Partial<SnoozeQuery> = {}): SnoozeQuery {
  return {
    nowMs: NOW,
    userId: 'alice',
    ruleId: 'r1',
    deviceId: 0,
    addonEventPayload: { series: 'X', season: '2' },
    ...over,
  }
}

describe('payloadMatch — which addon events a window silences', () => {
  it('silences an addon event whose payload carries the value', () => {
    expect(activeSnoozeFor([win()], q())?.id).toBe('s1')
  })
  it('does not silence a different value', () => {
    expect(activeSnoozeFor([win()], q({ addonEventPayload: { series: 'Y' } }))).toBeNull()
  })
  it('matches case-insensitively', () => {
    expect(activeSnoozeFor([win()], q({ addonEventPayload: { Series: 'x' } }))?.id).toBe('s1')
  })
  it('needs EVERY key to match (AND)', () => {
    const w = win({ payloadMatch: { series: 'X', season: '3' } })
    expect(activeSnoozeFor([w], q())).toBeNull()
    expect(activeSnoozeFor([w], q({ addonEventPayload: { series: 'X', season: '3' } }))?.id).toBe(
      's1',
    )
  })
  it('a payload lacking the key is not a match', () => {
    expect(activeSnoozeFor([win()], q({ addonEventPayload: { season: '2' } }))).toBeNull()
  })
  it('never matches a subject that is not an addon event', () => {
    const { addonEventPayload: _drop, ...device } = q()
    expect(activeSnoozeFor([win()], { ...device, deviceId: 101 })).toBeNull()
  })
  it('an unfiltered window still wins the digest over a filtered one at equal scope', () => {
    const plain = win({ id: 'plain', payloadMatch: undefined })
    expect(activeSnoozeFor([win(), plain], q())?.id).toBe('plain')
  })
})

describe('payloadMatch — create-time bounds', () => {
  const base = { scope: 'all', durationMinutes: 60 } as const
  it('accepts a bounded filter', () => {
    expect(NcSnoozeInputSchema.safeParse({ ...base, payloadMatch: { series: 'X' } }).success).toBe(
      true,
    )
  })
  it('rejects empty, empty value, too many keys', () => {
    expect(NcSnoozeInputSchema.safeParse({ ...base, payloadMatch: {} }).success).toBe(false)
    expect(NcSnoozeInputSchema.safeParse({ ...base, payloadMatch: { a: '' } }).success).toBe(false)
    const nine = Object.fromEntries(Array.from({ length: 9 }, (_, i) => [`k${i}`, 'v']))
    expect(NcSnoozeInputSchema.safeParse({ ...base, payloadMatch: nine }).success).toBe(false)
  })
})

describe('payloadMatch — the digest names the filter', () => {
  const EN = new NcTextCatalog()
  const row: NcSnoozeSuppressed = {
    snoozeId: 's1',
    targetId: 't1',
    ruleId: 'r1',
    ruleName: 'New episode',
    count: 2,
    firstAt: NOW,
    lastAt: NOW,
  }
  it('says the filter in the header and has no device in the line', () => {
    const digest = buildSnoozeDigest(EN, win(), [row], new Map())
    expect(digest?.body).toContain('series = X')
    expect(digest?.body).toContain('• New episode — 2')
    expect(digest?.body).not.toContain(' on ')
  })
})
