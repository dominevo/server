import { describe, expect, it } from 'vitest'
import { AGENDA_MAX_WINDOWS, agendaMoreState, nextAgendaWindows, reachedEnd } from '../agenda-more.js'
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

describe('agendaMoreState', () => {
  it('is idle when what was asked for is on screen, whatever a background read does', () => {
    expect(agendaMoreState({ requested: 2, loaded: 2, isError: false })).toBe('idle')
    expect(agendaMoreState({ requested: 2, loaded: 2, isError: true })).toBe('idle')
  })
  it('is loading while the next window has not come, failed when its read failed', () => {
    expect(agendaMoreState({ requested: 3, loaded: 2, isError: false })).toBe('loading')
    expect(agendaMoreState({ requested: 3, loaded: 2, isError: true })).toBe('failed')
  })
})
