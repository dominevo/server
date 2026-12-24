import { describe, expect, it } from 'vitest'
import { AGENDA_DAYS, agendaRange, fetchWindow, stepAnchor, visibleRange } from '../calendar-nav.js'

const local = (y: number, m: number, d: number): number => new Date(y, m - 1, d).getTime()

describe('visibleRange', () => {
  it('covers the whole month grid, week and day', () => {
    expect(visibleRange('month', local(2026, 12, 20))).toEqual({ firstDayMs: local(2026, 11, 30), endDayMs: local(2027, 1, 4) })
    expect(visibleRange('week', local(2026, 12, 20))).toEqual({ firstDayMs: local(2026, 12, 14), endDayMs: local(2026, 12, 21) })
    expect(visibleRange('day', local(2026, 12, 20))).toEqual({ firstDayMs: local(2026, 12, 20), endDayMs: local(2026, 12, 21) })
  })
  it('reads the agenda from the given day on, whatever its hour', () => {
    const range = agendaRange(new Date(2026, 11, 20, 15, 30).getTime())
    expect(range.firstDayMs).toBe(local(2026, 12, 20))
    expect(range.endDayMs).toBe(local(2027, 2, 18))
    expect(AGENDA_DAYS).toBe(60)
  })
})

describe('stepAnchor', () => {
  it('steps a month, a week, a day', () => {
    expect(stepAnchor('month', local(2026, 12, 20), 1)).toBe(local(2027, 1, 1))
    expect(stepAnchor('week', local(2026, 12, 20), -1)).toBe(local(2026, 12, 13))
    expect(stepAnchor('day', local(2026, 12, 31), 1)).toBe(local(2027, 1, 1))
  })
})

describe('fetchWindow', () => {
  it('pads a day each side so a UTC-dated all-day event is never missed', () => {
    const win = fetchWindow({ firstDayMs: local(2026, 12, 20), endDayMs: local(2026, 12, 21) })
    expect(win).toEqual({ startMs: local(2026, 12, 19), endMs: local(2026, 12, 22) })
  })
})
