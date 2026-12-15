import { describe, expect, it } from 'vitest'
import {
  historyDeviceIds,
  isStateSummaryHistoryRow,
  parseRuleHistory,
  parseRuleLastRuns,
  relativeTimeOf,
} from '../rule-history-reads.js'

const ENTRY = {
  id: 'r:1:t',
  ruleId: 'r',
  ruleName: 'Door',
  delivery: 'immediate',
  targetId: 't',
  deviceId: 7,
  recordKind: 'device-event',
  recordId: 'e1',
  subject: { className: 'person', zones: [], timestamp: 1000 },
  status: 'sent',
  attempts: 1,
  createdAt: 1000,
  updatedAt: 1000,
}

describe('parseRuleLastRuns', () => {
  it('throws on a method the hub does not have, and on an unreadable shape, never an empty answer', () => {
    expect(() => parseRuleLastRuns(null)).toThrow(/not available/)
    expect(() => parseRuleLastRuns({ runs: 'x' })).toThrow(/unreadable/)
  })

  it('keeps an answered horizon', () => {
    expect(parseRuleLastRuns({ runs: [], horizonMs: null })).toEqual({ runs: [], horizonMs: null })
  })
})

describe('parseRuleHistory', () => {
  it('throws on no answer or no list', () => {
    expect(() => parseRuleHistory(null)).toThrow(/not available/)
    expect(() => parseRuleHistory({})).toThrow(/unreadable/)
  })

  it('keeps the rows it can read and counts the ones it cannot', () => {
    const page = parseRuleHistory({ entries: [ENTRY, { id: 'broken' }] })
    expect(page.entries.map((e) => e.id)).toEqual(['r:1:t'])
    expect(page.dropped).toBe(1)
  })
})

describe('isStateSummaryHistoryRow', () => {
  it('names a summary by its flag or by its record id, and nothing else', () => {
    expect(isStateSummaryHistoryRow({ recordId: 'x', subject: { systemEvent: { data: { stateSummary: true } } } })).toBe(true)
    expect(isStateSummaryHistoryRow({ recordId: 'state-summary:1', subject: {} })).toBe(true)
    expect(isStateSummaryHistoryRow({ recordId: 'x', subject: { systemEvent: { data: {} } } })).toBe(false)
  })

  it('asks no device name for a summary', () => {
    const summary = { ...ENTRY, id: 's', deviceId: 0, recordId: 'state-summary:1' }
    const entries = parseRuleHistory({ entries: [ENTRY, summary] }).entries
    expect(historyDeviceIds(entries)).toEqual([7])
  })
})

describe('relativeTimeOf', () => {
  const NOW = 10 * 24 * 60 * 60_000
  it('is minutes, hours, days, then a date', () => {
    expect(relativeTimeOf(NOW - 5_000, NOW)).toEqual({ key: 'v2.artifacts.time.now' })
    expect(relativeTimeOf(NOW - 5 * 60_000, NOW)).toEqual({ key: 'v2.artifacts.time.minutesAgo', count: 5 })
    expect(relativeTimeOf(NOW - 3 * 3_600_000, NOW)).toEqual({ key: 'v2.artifacts.time.hoursAgo', count: 3 })
    expect(relativeTimeOf(NOW - 2 * 86_400_000, NOW)).toEqual({ key: 'v2.artifacts.time.daysAgo', count: 2 })
    expect(relativeTimeOf(NOW - 8 * 86_400_000, NOW)).toBeNull()
  })
})
