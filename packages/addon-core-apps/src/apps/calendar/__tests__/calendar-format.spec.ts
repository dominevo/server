import { describe, expect, it } from 'vitest'
import { eventDateLine, timeRange, viewTitle, weekTitle } from '../calendar-format.js'
import type { CalendarEvent } from '../calendar-types.js'

const local = (y: number, m: number, d: number, h = 0, min = 0): number => new Date(y, m - 1, d, h, min).getTime()

describe('weekTitle', () => {
  it('prints one month once, two months when the week crosses, two years when it crosses the new year', () => {
    expect(weekTitle(local(2026, 12, 20), 'en')).toBe('Dec 14 – 20')
    expect(weekTitle(local(2026, 12, 1), 'en')).toBe('Nov 30 – Dec 6')
    expect(weekTitle(local(2026, 12, 31), 'en')).toBe('Dec 28, 2026 – Jan 3, 2027')
  })
  it('follows the language', () => {
    expect(weekTitle(local(2026, 12, 20), 'it')).toContain('dic')
  })
})

describe('viewTitle', () => {
  it('names the month for month and agenda, the day for day', () => {
    expect(viewTitle('month', local(2026, 12, 20), 'en')).toBe('December 2026')
    expect(viewTitle('agenda', local(2026, 12, 20), 'en')).toBe('December 2026')
    expect(viewTitle('day', local(2026, 12, 20), 'en')).toBe('Sunday, Dec 20')
  })
})

describe('event lines', () => {
  const ev = (over: Partial<CalendarEvent>): CalendarEvent => ({ id: '1', calendarId: 'c', title: 'Meeting', startMs: local(2026, 12, 22, 11), endMs: local(2026, 12, 22, 12), ...over })
  it('has no time range for an all-day event', () => {
    expect(timeRange(ev({ allDay: true, startMs: Date.UTC(2026, 11, 22), endMs: Date.UTC(2026, 11, 23) }), 'en')).toBeNull()
  })
  it('names the end day of an event that crosses midnight', () => {
    expect(timeRange(ev({ endMs: local(2026, 12, 23, 1) }), 'en')).toContain('Wed, Dec 23')
    expect(timeRange(ev({}), 'en')).not.toContain('Dec')
  })
  it('prints one date for a one-day all-day event and a span for several days', () => {
    const one = ev({ allDay: true, startMs: Date.UTC(2026, 11, 22), endMs: Date.UTC(2026, 11, 23) })
    expect(eventDateLine(one, 'en')).toBe('Tuesday, December 22')
    expect(eventDateLine({ ...one, endMs: Date.UTC(2026, 11, 25) }, 'en')).toBe('Tue, Dec 22 – Thu, Dec 24')
  })
})
