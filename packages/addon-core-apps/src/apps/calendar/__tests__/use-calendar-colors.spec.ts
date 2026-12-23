// @vitest-environment jsdom
/** A calendar's automatic colour is measured against the DARK palette whatever theme is on screen, then painted in the active one. */
import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { CALENDAR_PREFS_DEFAULTS } from '../calendar-prefs.js'
import type { CalendarEntry } from '../calendar-types.js'
import { useCalendarColors } from '../use-calendar-colors.js'

const themes = vi.hoisted(() => {
  const slots = ['primary', 'info', 'success', 'warning', 'favourite', 'danger', 'live', 'stationary']
  const filler = (): Record<string, string> => Object.fromEntries(slots.map((slot, index) => [slot, `#${(index * 16 + 16).toString(16).padStart(2, '0')}8080`]))
  return { dark: { ...filler(), primary: '#0000ff', danger: '#ff0000' }, light: { ...filler(), primary: '#aaaaaa', danger: '#0000fe' } }
})
const LIGHT = themes.light

vi.mock('@dominevo/viewer-kit', () => ({ useKitTheme: () => ({ colors: themes.light }) }))
vi.mock('../kit-parts.js', () => ({ KIT_THEME: themes }))

describe('useCalendarColors', () => {
  it('picks the slot against the dark palette and paints it in the active theme', () => {
    const work: CalendarEntry = { id: 'work', name: 'Work', source: 'addon', enabled: true, writes: [], color: '#0000ff', defaultColor: '#0000ff', visible: true }
    const calendars = [work]
    const { result } = renderHook(() => useCalendarColors(calendars, CALENDAR_PREFS_DEFAULTS))
    // Against the dark palette #0000ff is `primary`; against the light one it would be `danger` (#0000fe).
    expect(result.current('work')).toBe(LIGHT.primary)
  })
})
