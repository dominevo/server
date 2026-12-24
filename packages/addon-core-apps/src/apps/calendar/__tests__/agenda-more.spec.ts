import { describe, expect, it } from 'vitest'
import { AGENDA_MAX_WINDOWS, agendaProgress, mergeWindows, nextAgendaWindows, reachedEnd } from '../agenda-more.js'
import { AGENDA_DAYS, agendaRange } from '../calendar-nav.js'

const local = (y: number, m: number, d: number): number => new Date(y, m - 1, d).getTime()

describe('agendaRange', () => {
  it('grows by one window of days at a time, always from the same day', () => {
    const one = agendaRange(local(2026, 12, 20))
    const three = agendaRange(local(2026, 12, 20), 3)
    expect(three.firstDayMs).toBe(one.firstDayMs)
    expect(Math.round((three.endDayMs - three.firstDayMs) / 86_400_000)).toBe(3 * AGENDA_DAYS)
  })
})

describe('reachedEnd', () => {
  it('is the last stretch of a list that scrolls', () => {
    expect(reachedEnd({ offsetY: 0, viewportHeight: 800, contentHeight: 2000 })).toBe(false)
    expect(reachedEnd({ offsetY: 1000, viewportHeight: 800, contentHeight: 2000 })).toBe(false)
    expect(reachedEnd({ offsetY: 1150, viewportHeight: 800, contentHeight: 2000 })).toBe(true)
    expect(reachedEnd({ offsetY: 1200, viewportHeight: 800, contentHeight: 2000 })).toBe(true)
  })
  it('is at once for a list too short to scroll: its end is on screen', () => {
    expect(reachedEnd({ offsetY: 0, viewportHeight: 800, contentHeight: 300 })).toBe(true)
  })
  it('is not known before the list was measured', () => {
    expect(reachedEnd({ offsetY: 0, viewportHeight: 0, contentHeight: 0 })).toBe(false)
  })
})

describe('nextAgendaWindows', () => {
  it('adds one window, up to the bound, then says there is no more', () => {
    expect(nextAgendaWindows(1)).toBe(2)
    expect(nextAgendaWindows(AGENDA_MAX_WINDOWS - 1)).toBe(AGENDA_MAX_WINDOWS)
    expect(nextAgendaWindows(AGENDA_MAX_WINDOWS)).toBeNull()
  })
})

describe('agendaProgress', () => {
  const ok = { answered: true, isError: false }
  const waiting = { answered: false, isError: false }
  const failed = { answered: false, isError: true }
  const staleFailure = { answered: true, isError: true }

  it('is idle when every window asked for has answered, whatever windows not asked for say', () => {
    expect(agendaProgress([ok, ok, waiting, failed], 2)).toEqual({ loaded: 2, state: 'idle' })
  })
  it('keeps a window that answered once when a later read of it fails', () => {
    expect(agendaProgress([ok, staleFailure], 2)).toEqual({ loaded: 2, state: 'idle' })
  })
  it('is loading at the first window that has not answered, failed when its read failed', () => {
    expect(agendaProgress([ok, ok, waiting], 3)).toEqual({ loaded: 2, state: 'loading' })
    expect(agendaProgress([ok, ok, failed], 3)).toEqual({ loaded: 2, state: 'failed' })
  })
  it('shows nothing past a missing window, even when a later one answered', () => {
    expect(agendaProgress([ok, failed, ok], 3)).toEqual({ loaded: 1, state: 'failed' })
  })
})

describe('mergeWindows', () => {
  const event = (id: string, startMs: number, calendarId = 'c') => ({ id, calendarId, startMs })
  it('keeps once an event two windows both answered, in the order read', () => {
    expect(mergeWindows([[event('a', 1), event('b', 2)], [event('b', 2), event('c', 3)]])).toEqual([event('a', 1), event('b', 2), event('c', 3)])
  })
  it('keeps the same id in two calendars, and two occurrences of a repeating event', () => {
    expect(mergeWindows([[event('a', 1)], [event('a', 1, 'd'), event('a', 9)]])).toHaveLength(3)
  })
})
