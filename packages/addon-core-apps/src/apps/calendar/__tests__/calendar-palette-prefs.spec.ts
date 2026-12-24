import { describe, expect, it } from 'vitest'
import { CALENDAR_PALETTE, nearestSlot, slotFor, type SlotColors } from '../calendar-palette.js'
import { CALENDAR_PREFS_DEFAULTS, isHidden, parseCalendarPrefs, withHidden, withMonthMode, withSlot, withView } from '../calendar-prefs.js'

/** The slots' colours in the theme the viewer measured against (its dark one); the bundle receives the active theme's from the kit. */
const DARK: SlotColors = {
  primary: '#f59e42',
  info: '#60a5fa',
  success: '#4ade80',
  warning: '#fbbf24',
  favourite: '#ff4d6d',
  danger: '#f87171',
  live: '#22d3ee',
  stationary: '#8b98a5',
}

describe('nearestSlot', () => {
  it('maps each slot exact dark colour to itself', () => {
    for (const slot of CALENDAR_PALETTE) expect(nearestSlot(DARK[slot], DARK)).toBe(slot)
  })
  it('maps a hub colour to the nearest token, not the first', () => {
    expect(nearestSlot('#3b82f6', DARK)).toBe('info')
    expect(nearestSlot('#16a34a', DARK)).toBe('success')
  })
  it('falls back to the first slot for a colour it cannot read', () => {
    expect(nearestSlot('blue', DARK)).toBe('primary')
  })
  it('prefers the person choice over the hub colour', () => {
    expect(slotFor('#3b82f6', 'danger', DARK)).toBe('danger')
    expect(slotFor('#3b82f6', undefined, DARK)).toBe('info')
  })
})

describe('calendar prefs', () => {
  it('drops an unknown slot and a malformed entry, keeps the rest', () => {
    const prefs = parseCalendarPrefs({ calendars: { a: { slot: 'info', hidden: true }, b: { slot: 'chartreuse' }, c: 7 } })
    expect(prefs.calendars).toEqual({ a: { slot: 'info', hidden: true } })
  })
  it('reads anything that is not a document as the defaults', () => {
    expect(parseCalendarPrefs(null)).toBe(CALENDAR_PREFS_DEFAULTS)
    expect(parseCalendarPrefs({ calendars: 3 })).toEqual(CALENDAR_PREFS_DEFAULTS)
  })
  it('keeps a known view, falls back from an unknown one, and keeps the view when a calendar changes', () => {
    expect(parseCalendarPrefs({ calendars: {}, view: 'week' }).view).toBe('week')
    expect(parseCalendarPrefs({ calendars: {}, view: 'year' }).view).toBe('month')
    expect(withHidden(withView(CALENDAR_PREFS_DEFAULTS, 'day'), 'a', true).view).toBe('day')
  })
  it('reads a stored agenda view as the month: the agenda is a section of the bottom bar, no longer a view', () => {
    expect(parseCalendarPrefs({ calendars: {}, view: 'agenda' }).view).toBe('month')
  })
  it('the month mode defaults to compact, survives a calendar change, and reads a document stored before it existed', () => {
    expect(CALENDAR_PREFS_DEFAULTS.monthMode).toBe('compact')
    expect(parseCalendarPrefs({ calendars: {}, view: 'week' }).monthMode).toBe('compact')
    expect(parseCalendarPrefs({ calendars: {}, monthMode: 'expanded' }).monthMode).toBe('expanded')
    expect(parseCalendarPrefs({ calendars: {}, monthMode: 'huge' }).monthMode).toBe('compact')
    expect(parseCalendarPrefs({ monthMode: 'expanded' }).monthMode).toBe('expanded')
    expect(withHidden(withMonthMode(CALENDAR_PREFS_DEFAULTS, 'expanded'), 'a', true).monthMode).toBe('expanded')
  })
  it('hides and shows without leaving an empty entry behind, and keeps the colour', () => {
    const hidden = withHidden(withSlot(CALENDAR_PREFS_DEFAULTS, 'a', 'info'), 'a', true)
    expect(isHidden(hidden, 'a')).toBe(true)
    const shown = withHidden(hidden, 'a', false)
    expect(shown.calendars).toEqual({ a: { slot: 'info' } })
    expect(withHidden(CALENDAR_PREFS_DEFAULTS, 'z', true).calendars).toEqual({ z: { hidden: true } })
    expect(withHidden(withHidden(CALENDAR_PREFS_DEFAULTS, 'z', true), 'z', false).calendars).toEqual({})
  })
})
