// @vitest-environment jsdom
/**
 * A calendar's automatic colour is judged against the DARK palette (`KIT_THEME.dark`) and painted in the active theme.
 * The colour sheet marks the SAME slot the events use, not the slot the light palette would pick for the same hex.
 */
import { cleanup, fireEvent, render, renderHook } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { CALENDAR_PREFS_DEFAULTS } from '../calendar-prefs.js'
import { CalendarPrefsProvider } from '../calendar-prefs-context.js'
import type { CalendarEntry } from '../calendar-types.js'
import { CalendarsList } from '../CalendarsList.js'
import { useCalendarColors } from '../use-calendar-colors.js'
import { resetHost } from './host-stubs/fake-host.js'

const themes = vi.hoisted(() => {
  const slots = ['primary', 'info', 'success', 'warning', 'favourite', 'danger', 'live', 'stationary']
  const filler = (): Record<string, string> => Object.fromEntries(slots.map((slot, index) => [slot, `#${(index * 16 + 16).toString(16).padStart(2, '0')}8080`]))
  return { dark: { ...filler(), primary: '#0000ff', danger: '#ff0000' }, light: { ...filler(), primary: '#aaaaaa', danger: '#0000fe' } }
})

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('react-native-safe-area-context', async () => (await import('./host-stubs/fake-host.js')).safeArea)
vi.mock('@dominevo/viewer-kit', async () => ({ ...(await import('./host-stubs/fake-host.js')).kit, KIT_THEME: themes, useKitTheme: () => ({ colors: themes.light }) }))

// Against the dark palette #0000ff is `primary`; against the light one it would be `danger` (#0000fe).
const WORK: CalendarEntry = { id: 'work', name: 'Work', source: 'addon', enabled: true, writes: ['create'], color: '#0000ff', defaultColor: '#0000ff', visible: true }

afterEach(cleanup)

describe('the colour a calendar shows', () => {
  it('events and the colour sheet agree on the dark-measured slot', () => {
    resetHost()
    const events = renderHook(() => useCalendarColors([WORK], CALENDAR_PREFS_DEFAULTS))
    const wrapper = (child: ReactNode): ReactNode => createElement(CalendarPrefsProvider, null, child)
    const view = render(wrapper(createElement(CalendarsList, { calendars: [WORK] })))
    fireEvent.click(view.getByTestId('calendar-colour-work'))
    const grid = view.getByTestId('swatch-grid')
    expect(grid.getAttribute('data-selected')).toBe('primary')
    const selected = grid.querySelector('[data-swatch="primary"]')
    expect(selected?.getAttribute('data-color')).toBe(themes.light.primary)
    expect(events.result.current('work')).toBe(selected?.getAttribute('data-color'))
  })
})
