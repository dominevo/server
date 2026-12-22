import { describe, expect, it } from 'vitest'
import { agendaGroups, daySummary, eventLocalSpan, eventTouchesDay, layoutDay, lastDayOf } from '../calendar-layout.js'
import { addDays } from '../calendar-dates.js'
import type { CalendarEvent } from '../calendar-types.js'

const local = (y: number, m: number, d: number, h = 0, min = 0): number => new Date(y, m - 1, d, h, min).getTime()
const utcDay = (y: number, m: number, d: number): number => Date.UTC(y, m - 1, d)
const DAY = local(2026, 12, 22)

function timed(id: string, startH: number, endH: number, calendarId = 'c1', startMin = 0, endMin = 0): CalendarEvent {
  return { id, calendarId, title: id, startMs: local(2026, 12, 22, startH, startMin), endMs: local(2026, 12, 22, endH, endMin) }
}
function allDay(id: string, from: [number, number, number], lastDay: [number, number, number], calendarId = 'c1'): CalendarEvent {
  const [y, m, d] = lastDay
  return { id, calendarId, title: id, allDay: true, startMs: utcDay(...from), endMs: utcDay(y, m, d + 1) }
}

describe('all-day events are dates, not instants', () => {
  it('reads the UTC-midnight dates as the same local dates', () => {
    const ev = allDay('a', [2026, 12, 20], [2026, 12, 20])
    const span = eventLocalSpan(ev)
    expect(span.startMs).toBe(local(2026, 12, 20))
    expect(span.endMs).toBe(local(2026, 12, 21))
  })
  it('touches the days it names and no other, whatever the zone offset', () => {
    const ev = allDay('a', [2026, 12, 20], [2026, 12, 21])
    expect([19, 20, 21, 22].map((d) => eventTouchesDay(ev, local(2026, 12, d)))).toEqual([false, true, true, false])
  })
  it('widens a degenerate all-day end to one day', () => {
    const ev: CalendarEvent = { id: 'x', calendarId: 'c', title: 'x', allDay: true, startMs: utcDay(2026, 12, 20), endMs: utcDay(2026, 12, 20) }
    expect(eventLocalSpan(ev).endMs).toBe(local(2026, 12, 21))
  })
  it('reports the last day an all-day event covers, not the exclusive end', () => {
    expect(lastDayOf(allDay('a', [2026, 12, 20], [2026, 12, 22]))).toBe(local(2026, 12, 22))
    expect(lastDayOf(timed('t', 9, 10))).toBe(local(2026, 12, 22))
  })
})

describe('layoutDay', () => {
  it('separates the all-day strip from the timed blocks', () => {
    const layout = layoutDay([allDay('paper', [2026, 12, 22], [2026, 12, 22]), timed('gym', 18, 19)], DAY)
    expect(layout.allDay.map((e) => e.id)).toEqual(['paper'])
    expect(layout.timed.map((p) => p.event.id)).toEqual(['gym'])
    expect(layout.timed[0]).toMatchObject({ startMin: 18 * 60, endMin: 19 * 60, column: 0, columns: 1 })
  })
  it('clips an event that crosses midnight to each day it touches', () => {
    const night: CalendarEvent = { id: 'n', calendarId: 'c', title: 'n', startMs: local(2026, 12, 21, 22), endMs: local(2026, 12, 22, 2, 30) }
    expect(layoutDay([night], DAY).timed[0]).toMatchObject({ startMin: 0, endMin: 150 })
    expect(layoutDay([night], addDays(DAY, -1)).timed[0]).toMatchObject({ startMin: 22 * 60, endMin: 24 * 60 })
    expect(layoutDay([night], addDays(DAY, 1)).timed).toHaveLength(0)
  })
  it('gives a very short event a tappable block that never runs past midnight', () => {
    const blip: CalendarEvent = { id: 'b', calendarId: 'c', title: 'b', startMs: local(2026, 12, 22, 23, 50), endMs: local(2026, 12, 22, 23, 55) }
    const p = layoutDay([blip], DAY).timed[0]
    expect(p?.endMin).toBe(1440)
    expect((p?.endMin ?? 0) - (p?.startMin ?? 0)).toBe(30)
  })
  it('puts two overlapping events side by side and a third that starts after both on the full width', () => {
    const layout = layoutDay([timed('a', 9, 11), timed('b', 10, 12), timed('c', 13, 14)], DAY)
    const by = (id: string) => layout.timed.find((p) => p.event.id === id)
    expect([by('a')?.column, by('a')?.columns]).toEqual([0, 2])
    expect([by('b')?.column, by('b')?.columns]).toEqual([1, 2])
    expect([by('c')?.column, by('c')?.columns]).toEqual([0, 1])
  })
  it('reuses a freed lane inside one cluster: a long event beside two sequential ones needs two lanes, not three', () => {
    const layout = layoutDay([timed('long', 9, 13), timed('s1', 9, 10), timed('s2', 10, 11)], DAY)
    const by = (id: string) => layout.timed.find((p) => p.event.id === id)
    expect(by('long')?.columns).toBe(2)
    expect(by('s1')?.column).toBe(1)
    expect(by('s2')?.column).toBe(1)
  })
  it('does not call back-to-back events overlapping', () => {
    const layout = layoutDay([timed('a', 9, 10), timed('b', 10, 11)], DAY)
    expect(layout.timed.map((p) => p.columns)).toEqual([1, 1])
  })
  it('counts the padding of a short event when it decides overlap', () => {
    // 09:00-09:05 is drawn 30 minutes tall, so a 09:20 event shares its width.
    const layout = layoutDay([timed('a', 9, 9, 'c', 0, 5), timed('b', 9, 10, 'c', 20, 0)], DAY)
    expect(layout.timed.map((p) => p.columns)).toEqual([2, 2])
  })
})

describe('daySummary', () => {
  it('lists each calendar once, caps the dots and counts the rest', () => {
    const events = [timed('a', 9, 10, 'x'), timed('b', 10, 11, 'x'), timed('c', 11, 12, 'y'), timed('d', 12, 13, 'z'), timed('e', 13, 14, 'w')]
    expect(daySummary(events, DAY, 3)).toMatchObject({ calendarIds: ['x', 'y', 'z'], more: 1, count: 5, hasAllDay: false })
  })
  it('flags an all-day event', () => {
    expect(daySummary([allDay('p', [2026, 12, 22], [2026, 12, 22])], DAY).hasAllDay).toBe(true)
  })
})

describe('agendaGroups', () => {
  it('lists only days with events, in order, with an all-day event first', () => {
    const events = [timed('late', 18, 19), timed('early', 9, 10), allDay('paper', [2026, 12, 22], [2026, 12, 22]), { ...timed('next', 9, 10), startMs: local(2026, 12, 24, 9), endMs: local(2026, 12, 24, 10) }]
    const groups = agendaGroups(events, local(2026, 12, 20), local(2026, 12, 30))
    expect(groups.map((g) => g.dayMs)).toEqual([local(2026, 12, 22), local(2026, 12, 24)])
    expect(groups[0]?.events.map((e) => e.id)).toEqual(['paper', 'early', 'late'])
  })
  it('repeats a multi-day event on each day and stops at the window end', () => {
    const groups = agendaGroups([allDay('trip', [2026, 12, 22], [2026, 12, 24])], local(2026, 12, 23), local(2026, 12, 24))
    expect(groups.map((g) => g.dayMs)).toEqual([local(2026, 12, 23)])
  })
})
