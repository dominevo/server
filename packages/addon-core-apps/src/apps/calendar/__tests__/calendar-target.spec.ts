import { describe, expect, it } from 'vitest'

import { findTargetEvent, parseCalendarTarget, parseDayTarget } from '../calendar-target.js'

describe('calendar landing target', () => {
  it('reads day:YYYY-MM-DD as local midnight', () => {
    expect(parseCalendarTarget('day:2026-12-21')).toEqual({ kind: 'day', dayMs: new Date(2026, 11, 21).getTime() })
  })
  it('refuses a day that does not exist or is not that shape', () => {
    expect(parseDayTarget('2026-02-30')).toBeNull()
    expect(parseDayTarget('2026-13-01')).toBeNull()
    expect(parseDayTarget('2026-1-1')).toBeNull()
    expect(parseCalendarTarget('day:tomorrow')).toBeNull()
  })
  it('reads event:<id> verbatim and ignores unknown kinds, empty values and no target', () => {
    expect(parseCalendarTarget('event:101')).toEqual({ kind: 'event', eventId: '101' })
    expect(parseCalendarTarget('event:')).toBeNull()
    expect(parseCalendarTarget('weather:')).toBeNull()
    expect(parseCalendarTarget('weather:home')).toEqual({ kind: 'weather', placeId: 'home' })
    expect(parseCalendarTarget('week:3')).toBeNull()
    expect(parseCalendarTarget(undefined)).toBeNull()
  })
  it('finds the event only among those loaded', () => {
    const dentist = { id: '101', calendarId: 'hub:family', title: 'Dentist', startMs: 1, endMs: 2 }
    expect(findTargetEvent([dentist], '101')).toBe(dentist)
    expect(findTargetEvent([dentist], '102')).toBeUndefined()
  })
})
