import { describe, expect, it } from 'vitest'
import { addDays, isoWeekOf, monthGrid, monthGridSpan, startOfWeek, weekDays } from '../calendar-dates.js'

const local = (y: number, m: number, d: number, h = 0, min = 0): number => new Date(y, m - 1, d, h, min).getTime()
const ymd = (ms: number): string => {
  const d = new Date(ms)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

describe('isoWeekOf', () => {
  it('puts the first days of January in the last week of the previous year when the week holds no Thursday of the new one', () => {
    expect(isoWeekOf(local(2021, 1, 1))).toEqual({ isoYear: 2020, week: 53 })
    expect(isoWeekOf(local(2022, 1, 1))).toEqual({ isoYear: 2021, week: 52 })
  })
  it('puts the last days of December in week 1 of the next year when the week holds its first Thursday', () => {
    expect(isoWeekOf(local(2024, 12, 30))).toEqual({ isoYear: 2025, week: 1 })
    expect(isoWeekOf(local(2025, 12, 29))).toEqual({ isoYear: 2026, week: 1 })
  })
  it('counts week 53 only in a 53-week year', () => {
    expect(isoWeekOf(local(2026, 12, 31))).toEqual({ isoYear: 2026, week: 53 })
    expect(isoWeekOf(local(2027, 1, 3))).toEqual({ isoYear: 2026, week: 53 })
    expect(isoWeekOf(local(2027, 1, 4))).toEqual({ isoYear: 2027, week: 1 })
  })
  it('does not depend on the time of day', () => {
    expect(isoWeekOf(local(2026, 12, 20, 23, 59)).week).toBe(isoWeekOf(local(2026, 12, 20, 0, 0)).week)
  })
})

describe('weeks', () => {
  it('starts on Monday, including when the anchor is a Sunday', () => {
    expect(ymd(startOfWeek(local(2026, 12, 20)))).toBe('2026-12-14')
    expect(ymd(startOfWeek(local(2026, 12, 14)))).toBe('2026-12-14')
  })
  it('lists seven consecutive days across a year boundary', () => {
    expect(weekDays(local(2026, 12, 31)).map(ymd)).toEqual([
      '2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01', '2027-01-02', '2027-01-03',
    ])
  })
  it('keeps one calendar day per step over a DST change', () => {
    const march = weekDays(local(2026, 3, 28)).map(ymd)
    expect(march).toEqual(['2026-03-23', '2026-03-24', '2026-03-25', '2026-03-26', '2026-03-27', '2026-03-28', '2026-03-29'])
    expect(ymd(addDays(local(2026, 10, 24), 2))).toBe('2026-10-26')
  })
})

describe('monthGrid', () => {
  it('draws December 2026 in five Monday-first rows with the neighbouring days dimmed', () => {
    const grid = monthGrid(local(2026, 12, 20))
    expect(grid).toHaveLength(5)
    expect(ymd(grid[0]?.days[0]?.dayMs ?? 0)).toBe('2026-11-30')
    expect(ymd(grid[4]?.days[6]?.dayMs ?? 0)).toBe('2027-01-03')
    expect(grid[0]?.days.map((c) => c.inMonth)).toEqual([false, true, true, true, true, true, true])
    expect(grid[4]?.days.map((c) => c.inMonth)).toEqual([true, true, true, true, false, false, false])
  })
  it('numbers the rows by ISO week, with the year boundary row belonging to week 53 of 2026', () => {
    const grid = monthGrid(local(2026, 12, 1))
    expect(grid.map((w) => w.isoWeek)).toEqual([
      { isoYear: 2026, week: 49 }, { isoYear: 2026, week: 50 }, { isoYear: 2026, week: 51 }, { isoYear: 2026, week: 52 }, { isoYear: 2026, week: 53 },
    ])
  })
  it('numbers January 2027 starting in week 53 of 2026', () => {
    const grid = monthGrid(local(2027, 1, 10))
    expect(grid[0]?.isoWeek).toEqual({ isoYear: 2026, week: 53 })
    expect(grid[1]?.isoWeek).toEqual({ isoYear: 2027, week: 1 })
  })
  it('needs four rows for a February that starts on a Monday, and six for a long month starting late in the week', () => {
    expect(monthGrid(local(2027, 2, 1))).toHaveLength(4)
    expect(monthGrid(local(2026, 8, 1))).toHaveLength(6)
  })
  it('reports the first and last day drawn', () => {
    const span = monthGridSpan(local(2026, 12, 20))
    expect([ymd(span.firstDayMs), ymd(span.lastDayMs)]).toEqual(['2026-11-30', '2027-01-03'])
  })
})
