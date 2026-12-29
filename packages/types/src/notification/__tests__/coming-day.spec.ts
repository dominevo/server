/** A coming day in words (planning#1740): which days, counted between which dates, in which zone. */
import { describe, expect, it } from 'vitest'
import { calendarDate, comingDay } from '../coming-day.js'

const TODAY = '2026-12-29' // a Tuesday

describe('comingDay', () => {
  it.each([
    ['it', '2026-12-29', 0, 'oggi (mar 29 dic)'],
    ['it', '2026-12-30', 1, 'domani (mer 30 dic)'],
    ['it', '2026-12-31', 2, 'tra 2 giorni (gio 31 dic)'],
    ['en', '2026-12-29', 0, 'today (Tue, Dec 29)'],
    ['en', '2026-12-30', 1, 'tomorrow (Wed, Dec 30)'],
    ['en', '2026-12-31', 2, 'in 2 days (Thu, Dec 31)'],
  ] as const)('%s, %s', (locale, day, daysAhead, text) => {
    expect(comingDay(locale, day, TODAY)).toMatchObject({ daysAhead, text })
  })

  it('begins a line with a capital, and a sentence does not', () => {
    expect(comingDay('it', '2026-12-31', TODAY)).toEqual({
      daysAhead: 2,
      text: 'tra 2 giorni (gio 31 dic)',
      heading: 'Tra 2 giorni (gio 31 dic)',
    })
  })

  it('goes on over the end of the year, up to six days ahead', () => {
    expect(comingDay('it', '2027-01-01', '2026-12-31')?.text).toBe('domani (ven 1 gen)')
    expect(comingDay('it', '2027-01-04', TODAY)?.text).toBe('tra 6 giorni (lun 4 gen)')
    expect(comingDay('en', '2027-01-04', TODAY)?.text).toBe('in 6 days (Mon, Jan 4)')
  })

  it('has no words for a week ahead, for the past, or for what is not a date', () => {
    expect(comingDay('it', '2027-01-05', TODAY)).toBeNull()
    expect(comingDay('it', '2026-12-28', TODAY)).toBeNull()
    expect(comingDay('it', '', TODAY)).toBeNull()
  })
})

describe('calendarDate', () => {
  it('is the date of the zone, not the one of UTC', () => {
    const at = Date.UTC(2026, 11, 29, 23, 30)
    expect(calendarDate(at, 'UTC')).toBe('2026-12-29')
    expect(calendarDate(at, 'Europe/Rome')).toBe('2026-12-30')
    expect(calendarDate(at, 'America/Los_Angeles')).toBe('2026-12-29')
  })

  it('counts days, not hours, over the nights the clocks change', () => {
    const rome = (atMs: number): string => calendarDate(atMs, 'Europe/Rome')
    // Oct 25 has 25 hours: 48 h 20 min lie between, and it is the next day.
    const autumn = [Date.UTC(2026, 9, 24, 22, 10), Date.UTC(2026, 9, 26, 22, 30)] as const
    expect(comingDay('it', rome(autumn[1]), rome(autumn[0]))?.daysAhead).toBe(1)
    // Mar 29 has 23 hours: 23 h 20 min lie between, and it is two days ahead.
    const spring = [Date.UTC(2026, 2, 28, 22, 50), Date.UTC(2026, 2, 29, 22, 10)] as const
    expect(comingDay('it', rome(spring[1]), rome(spring[0]))?.daysAhead).toBe(2)
  })
})
