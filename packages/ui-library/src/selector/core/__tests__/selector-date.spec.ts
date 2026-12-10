import { describe, expect, it } from 'vitest'
import {
  clampToBounds,
  formatDateInputValue,
  formatDateTimeInputValue,
  isDayEnabled,
  isWithinBounds,
  isMonthEnabled,
  isSameDay,
  monthGrid,
  parseDateInputValue,
  parseDateTimeInputValue,
  shiftMonth,
  startOfDay,
  withTime,
} from '../selector-date'

const day = (y: number, m: number, d: number, h = 0, min = 0): number =>
  new Date(y, m, d, h, min).getTime()

describe('selector date model', () => {
  it('startOfDay drops the time and isSameDay compares local days', () => {
    expect(startOfDay(day(2026, 11, 9, 17, 30))).toBe(day(2026, 11, 9))
    expect(isSameDay(day(2026, 11, 9, 1), day(2026, 11, 9, 23))).toBe(true)
    expect(isSameDay(day(2026, 11, 9, 23), day(2026, 11, 10))).toBe(false)
  })

  it('monthGrid returns whole Monday-first weeks with the month flagged', () => {
    // December 2026 starts on a Tuesday and has 31 days: 1 leading day, 5 weeks.
    const grid = monthGrid(2026, 11)
    expect(grid).toHaveLength(5)
    for (const row of grid) expect(row).toHaveLength(7)
    expect(grid[0]?.[0]?.inMonth).toBe(false)
    expect(grid[0]?.[1]).toMatchObject({ day: 1, inMonth: true })
    expect(grid.flat().filter((c) => c.inMonth)).toHaveLength(31)
  })

  it('monthGrid honours the week start', () => {
    const sunday = monthGrid(2026, 11, {}, 0)
    expect(sunday[0]?.[2]).toMatchObject({ day: 1, inMonth: true })
  })

  it('bounds disable days outside them, the bound days included', () => {
    const bounds = { minMs: day(2026, 11, 5, 12), maxMs: day(2026, 11, 20, 12) }
    expect(isDayEnabled(day(2026, 11, 4), bounds)).toBe(false)
    expect(isDayEnabled(day(2026, 11, 5), bounds)).toBe(true)
    expect(isDayEnabled(day(2026, 11, 20), bounds)).toBe(true)
    expect(isDayEnabled(day(2026, 11, 21), bounds)).toBe(false)
    const cell = monthGrid(2026, 11, bounds)
      .flat()
      .find((c) => c.inMonth && c.day === 3)
    expect(cell?.enabled).toBe(false)
  })

  it('isMonthEnabled is false for a month wholly outside the bounds', () => {
    const bounds = { minMs: day(2026, 5, 10), maxMs: day(2026, 6, 10) }
    expect(isMonthEnabled(2026, 4, bounds)).toBe(false)
    expect(isMonthEnabled(2026, 5, bounds)).toBe(true)
    expect(isMonthEnabled(2026, 6, bounds)).toBe(true)
    expect(isMonthEnabled(2026, 7, bounds)).toBe(false)
    expect(isMonthEnabled(2026, 5, { minMs: day(2026, 5, 10), maxMs: day(2026, 5, 12) })).toBe(true)
  })

  it('shiftMonth rolls the year', () => {
    expect(shiftMonth(2026, 11, 1)).toEqual({ year: 2027, month: 0 })
    expect(shiftMonth(2026, 0, -1)).toEqual({ year: 2025, month: 11 })
  })

  it('withTime keeps the date and clampToBounds clamps both ways', () => {
    expect(withTime(day(2026, 11, 9, 3), 14, 45)).toBe(day(2026, 11, 9, 14, 45))
    const bounds = { minMs: 100, maxMs: 200 }
    expect(clampToBounds(50, bounds)).toBe(100)
    expect(clampToBounds(250, bounds)).toBe(200)
    expect(clampToBounds(150, bounds)).toBe(150)
  })
})

describe('typed date text', () => {
  it('formats the shapes a native date and datetime-local input use, on the local clock', () => {
    expect(formatDateInputValue(day(2026, 0, 5, 23, 59))).toBe('2026-01-05')
    expect(formatDateTimeInputValue(day(2026, 0, 5, 7, 4))).toBe('2026-01-05T07:04')
  })

  it('parses what it formats, as local time', () => {
    expect(parseDateInputValue('2026-12-09')).toBe(day(2026, 11, 9))
    expect(parseDateTimeInputValue('2026-12-09T14:45')).toBe(day(2026, 11, 9, 14, 45))
    expect(parseDateTimeInputValue('2026-12-09 14:45')).toBe(day(2026, 11, 9, 14, 45))
    expect(parseDateTimeInputValue('2026-12-09T14:45:30')).toBe(day(2026, 11, 9, 14, 45))
  })

  it('refuses text that is not a real date', () => {
    expect(parseDateInputValue('2026-02-30')).toBeNull()
    expect(parseDateInputValue('09/12/2026')).toBeNull()
    expect(parseDateInputValue('')).toBeNull()
    expect(parseDateTimeInputValue('2026-12-09')).toBeNull()
    expect(parseDateTimeInputValue('2026-12-09T25:00')).toBeNull()
  })

  it('isWithinBounds is inclusive on both ends', () => {
    const b = { minMs: day(2026, 11, 1), maxMs: day(2026, 11, 20) }
    expect(isWithinBounds(day(2026, 11, 1), b)).toBe(true)
    expect(isWithinBounds(day(2026, 11, 20), b)).toBe(true)
    expect(isWithinBounds(day(2026, 10, 30), b)).toBe(false)
    expect(isWithinBounds(day(2026, 11, 21), b)).toBe(false)
  })
})
