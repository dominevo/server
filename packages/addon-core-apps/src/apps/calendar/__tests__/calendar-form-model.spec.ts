import { describe, expect, it } from 'vitest'
import { newEventState, problemsOf, stateFromEvent, toDraft, withAllDay, withEnd, withStart, writableCalendars, canWrite } from '../calendar-form-model.js'
import type { CalendarEntry, CalendarEvent } from '../calendar-types.js'

const local = (y: number, m: number, d: number, h = 0, min = 0): number => new Date(y, m - 1, d, h, min).getTime()

describe('toDraft', () => {
  it('writes an all-day span as UTC-midnight dates with an exclusive end, from local dates', () => {
    const state = { ...newEventState(local(2026, 12, 20), local(2026, 12, 20, 10), 'c'), title: ' Paper ', allDay: true, startMs: local(2026, 12, 20), endMs: local(2026, 12, 21) }
    const draft = toDraft(state)
    expect(draft).toMatchObject({ title: 'Paper', allDay: true, startMs: Date.UTC(2026, 11, 20), endMs: Date.UTC(2026, 11, 22) })
  })
  it('leaves empty location and notes out', () => {
    const draft = toDraft({ ...newEventState(local(2026, 12, 22), local(2026, 12, 22, 8), 'c'), title: 'Dentist', location: '  ', notes: 'Bring forms' })
    expect(draft).not.toHaveProperty('location')
    expect(draft.description).toBe('Bring forms')
  })
})

describe('stateFromEvent', () => {
  it('reads an all-day event back as local dates with an inclusive end, so edit then save changes nothing', () => {
    const ev: CalendarEvent = { id: '1', calendarId: 'c', title: 'Trip', allDay: true, startMs: Date.UTC(2026, 11, 20), endMs: Date.UTC(2026, 11, 23) }
    const state = stateFromEvent(ev)
    expect(state.startMs).toBe(local(2026, 12, 20))
    expect(state.endMs).toBe(local(2026, 12, 22))
    expect(toDraft(state)).toMatchObject({ startMs: ev.startMs, endMs: ev.endMs, allDay: true })
  })
})

describe('newEventState', () => {
  it('starts at the next full hour today and at 09:00 on another day, for one hour', () => {
    const today = newEventState(local(2026, 12, 22), local(2026, 12, 22, 14, 20), 'c')
    expect([new Date(today.startMs).getHours(), today.endMs - today.startMs]).toEqual([15, 3_600_000])
    const later = newEventState(local(2026, 12, 25), local(2026, 12, 22, 14, 20), 'c')
    expect(new Date(later.startMs).getHours()).toBe(9)
  })
})

describe('problemsOf', () => {
  const base = { ...newEventState(local(2026, 12, 22), local(2026, 12, 22, 8), 'c'), title: 'x' }
  it('asks for a title and a calendar', () => {
    expect(problemsOf({ ...base, title: '  ', calendarId: null })).toEqual(['title-required', 'calendar-required'])
  })
  it('refuses a timed end at or before the start, but lets an all-day end be the same day', () => {
    expect(problemsOf({ ...base, endMs: base.startMs })).toEqual(['ends-before-start'])
    expect(problemsOf({ ...base, allDay: true, startMs: local(2026, 12, 22), endMs: local(2026, 12, 22) })).toEqual([])
    expect(problemsOf({ ...base, allDay: true, startMs: local(2026, 12, 22), endMs: local(2026, 12, 21) })).toEqual(['ends-before-start'])
  })
})

describe('moving the fields', () => {
  const base = { ...newEventState(local(2026, 12, 22), local(2026, 12, 22, 8), 'c'), title: 'x' }
  it('keeps the length when the start moves', () => {
    const moved = withStart(base, local(2026, 12, 23, 16))
    expect(moved.endMs - moved.startMs).toBe(3_600_000)
  })
  it('keeps a multi-day all-day length when the start moves', () => {
    const trip = { ...base, allDay: true, startMs: local(2026, 12, 20), endMs: local(2026, 12, 22) }
    const moved = withStart(trip, local(2026, 12, 28, 15))
    expect([moved.startMs, moved.endMs]).toEqual([local(2026, 12, 28), local(2026, 12, 30)])
  })
  it('snaps to dates for all-day and back to a 09:00 hour', () => {
    const allDay = withAllDay(base, true)
    expect([allDay.startMs, allDay.endMs]).toEqual([local(2026, 12, 22), local(2026, 12, 22)])
    const back = withAllDay(allDay, false)
    expect([new Date(back.startMs).getHours(), back.endMs - back.startMs]).toEqual([9, 3_600_000])
  })
  it('sets an all-day end to a date', () => {
    expect(withEnd({ ...base, allDay: true }, local(2026, 12, 24, 13)).endMs).toBe(local(2026, 12, 24))
  })
})

describe('what can be written', () => {
  const cal = (id: string, writes: CalendarEntry['writes'], over: Partial<CalendarEntry> = {}): CalendarEntry =>
    ({ id, name: id, source: 'ha', enabled: true, writes, defaultColor: '#112233', color: '#112233', visible: true, ...over })
  it('lists only enabled, visible calendars that declare create', () => {
    const list = [cal('a', ['create']), cal('b', []), cal('c', ['create'], { enabled: false }), cal('d', ['create', 'update', 'delete'], { visible: false })]
    expect(writableCalendars(list).map((c) => c.id)).toEqual(['a'])
  })
  it('judges update and delete per operation, not per calendar', () => {
    expect(canWrite(cal('a', ['create']), 'update')).toBe(false)
    expect(canWrite(cal('a', ['create', 'update']), 'update')).toBe(true)
    expect(canWrite(undefined, 'delete')).toBe(false)
  })
})
