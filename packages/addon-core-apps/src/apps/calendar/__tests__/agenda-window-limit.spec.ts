// The hub refuses a calendars read wider than its limit; a day that loses or gains an hour must not push a window over.
import { CALENDARS_READ_MAX_RANGE_DAYS } from '@dominevo/types'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { AGENDA_MAX_WINDOWS } from '../agenda-more.js'
import { agendaWindowRange, agendaRange, fetchWindow, visibleRange } from '../calendar-nav.js'

const LIMIT_MS = CALENDARS_READ_MAX_RANGE_DAYS * 86_400_000
const span = (window: { readonly startMs: number; readonly endMs: number }): number => window.endMs - window.startMs
const saved = process.env.TZ

describe('the windows asked of the hub, where clocks change (Europe/Rome)', () => {
  beforeAll(() => {
    process.env.TZ = 'Europe/Rome'
  })
  afterAll(() => {
    process.env.TZ = saved
  })

  it('the time zone is the one named', () => {
    expect(new Date(2027, 9, 31, 12).getTimezoneOffset() - new Date(2027, 9, 30, 12).getTimezoneOffset()).toBe(60)
  })

  it('the Agenda window that crosses the end of summer time is within the limit', () => {
    expect(span(fetchWindow(agendaRange(new Date(2027, 8, 20).getTime())))).toBeLessThanOrEqual(LIMIT_MS)
  })

  it('every Agenda window is, from every day of two years', () => {
    const over: string[] = []
    for (let day = 0; day < 730; day += 1) {
      const from = new Date(2027, 0, 1 + day).getTime()
      for (let index = 0; index < AGENDA_MAX_WINDOWS; index += 1) {
        if (span(fetchWindow(agendaWindowRange(from, index))) > LIMIT_MS) over.push(`${new Date(from).toDateString()} #${index}`)
      }
    }
    expect(over).toEqual([])
  })

  it('consecutive Agenda windows leave no day out and share none', () => {
    const from = new Date(2027, 8, 20).getTime()
    for (let index = 0; index + 1 < AGENDA_MAX_WINDOWS; index += 1) {
      expect(agendaWindowRange(from, index + 1).firstDayMs).toBe(agendaWindowRange(from, index).endDayMs)
    }
    expect(agendaWindowRange(from, 0)).toEqual(agendaRange(from))
  })

  it('the month, week and day views are within the limit across both clock changes', () => {
    for (const anchor of [new Date(2027, 2, 15).getTime(), new Date(2027, 9, 15).getTime()]) {
      for (const view of ['month', 'week', 'day'] as const) expect(span(fetchWindow(visibleRange(view, anchor)))).toBeLessThanOrEqual(LIMIT_MS)
    }
  })
})
