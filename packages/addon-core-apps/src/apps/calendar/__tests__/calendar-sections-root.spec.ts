// @vitest-environment jsdom
/**
 * The bottom bar of the Calendar app (planning#1575), mounted over the fake host: which sections a window and a hub
 * get, what the host's Back does, what survives a visit to another section, where a launch target lands, and that the
 * bar never covers the last row of a grid. The fake `AppSections` behaves as the kit's: it keeps the active section to
 * itself, remembers it per state key and renders only the active one.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { handleBack, type BackTarget } from '../calendar-back.js'
import { CalendarDayProvider } from '../calendar-day-context.js'
import { CalendarNotifyProvider } from '../calendar-notify-context.js'
import { CalendarPrefsProvider } from '../calendar-prefs-context.js'
import { CALENDAR_PREFS_DEFAULTS, withView } from '../calendar-prefs.js'
import { CalendarSectionsProvider, resetCalendarSections } from '../calendar-sections-context.js'
import { CalendarSections } from '../CalendarSections.js'
import { useCalendarBack } from '../use-calendar-back.js'
import { ENGLISH, HubError, host, resetHost, setHost } from './host-stubs/fake-host.js'
import { hubHolds } from './host-stubs/fake-rules.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('react-native-safe-area-context', async () => (await import('./host-stubs/fake-host.js')).safeArea)
vi.mock('@react-navigation/native', async () => (await import('./host-stubs/fake-host.js')).navigation)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const NOW = new Date()
const at = (hour: number): number => new Date(NOW.getFullYear(), NOW.getMonth(), NOW.getDate(), hour).getTime()
const calendar = { id: 'hub:family', name: 'Family', source: 'addon', enabled: true, writes: ['create', 'update', 'delete'], color: '#336699', defaultColor: '#336699', visible: true }
const meeting = { id: 'e1', calendarId: 'hub:family', title: 'Meeting', startMs: at(10), endMs: at(11) }
const NEW_EVENT = ENGLISH['v2.calendarApp.newEvent'] ?? ''
const AGENDA = ENGLISH['v2.calendarApp.view.agenda'] ?? ''

type View = ReturnType<typeof render>

/** The stack's root as the entry mounts it, with no page pushed over the sections. */
function Root(): ReactNode {
  useCalendarBack(() => null)
  return createElement(CalendarSections)
}
const app = (): ReactNode =>
  createElement(
    CalendarPrefsProvider,
    null,
    createElement(CalendarNotifyProvider, null, createElement(CalendarSectionsProvider, null, createElement(CalendarDayProvider, null, createElement(Root)))),
  )
const mount = (): View => render(app())
const active = (view: View): string | null => view.getByTestId('app-sections').getAttribute('data-active')
const tabs = (view: View): readonly string[] => view.queryAllByTestId(/^section-tab-/).map((tab) => (tab.getAttribute('data-testid') ?? '').replace('section-tab-', ''))
const open = (view: View, id: string): void => void fireEvent.click(view.getByTestId(`section-tab-${id}`))
const back = (): boolean => (host.back === null ? false : host.back())
const monthTitle = (view: View): string => view.getByTestId('calendar-title').textContent ?? ''
const later = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

beforeEach(() => {
  resetHost()
  resetCalendarSections()
  host.hub = { 'calendarsRead.listCalendars': [calendar], 'calendarsRead.listEvents': [meeting] }
})
afterEach(cleanup)

describe('the sections of the bottom bar', () => {
  it('a phone has four: Calendar, Agenda, Calendars, Notifications; it opens on the Calendar', async () => {
    hubHolds()
    const view = mount()
    await view.findByTestId('calendar-title')
    expect(tabs(view)).toEqual(['calendar', 'agenda', 'calendars', 'notify'])
    expect(active(view)).toBe('calendar')
  })

  it('a wide window has three: the calendars stay in the panel beside the grid', async () => {
    hubHolds()
    setHost({ wide: true })
    const view = mount()
    expect(await view.findByTestId('calendar-panel')).toBeTruthy()
    expect(tabs(view)).toEqual(['calendar', 'agenda', 'notify'])
  })

  it('a window that becomes wide on "Calendars" lands on the Calendar', async () => {
    hubHolds()
    const view = mount()
    open(view, 'calendars')
    expect(active(view)).toBe('calendars')
    setHost({ wide: true })
    await waitFor(() => expect(active(view)).toBe('calendar'))
    expect(await view.findByTestId('calendar-panel')).toBeTruthy()
    // Back then leaves: the app knows it is on the first section.
    expect(back()).toBe(false)
  })

  it('a hub without calendar notifications has no Notifications section', async () => {
    const view = mount()
    await waitFor(() => expect(tabs(view)).toEqual(['calendar', 'agenda', 'calendars']))
  })

  it('an older hub, which refuses the read as an unknown procedure, has none either', async () => {
    host.hub['appRules.list'] = () => {
      throw new HubError('NOT_FOUND', 'any words')
    }
    const view = mount()
    await waitFor(() => expect(tabs(view)).toEqual(['calendar', 'agenda', 'calendars']))
  })

  it('the section stays, so the page can say what failed, when reading them failed', async () => {
    host.hub['appRules.list'] = () => {
      throw new Error('offline')
    }
    const view = mount()
    await later(30)
    expect(tabs(view)).toContain('notify')
  })

  it('the way to the calendars and to the notifications is the bar: no list action, no row above the list', async () => {
    hubHolds()
    const view = mount()
    await view.findByTestId('calendar-title')
    expect(view.queryByTestId('toolbar-calendars')).toBeNull()
    open(view, 'calendars')
    await view.findByText('Family')
    expect(view.queryByTestId('calendar-notify-entry')).toBeNull()
  })
})

describe('the host Back', () => {
  it('returns to the Calendar from another section, then leaves the app', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    expect(active(view)).toBe('agenda')
    expect(back()).toBe(true)
    await waitFor(() => expect(active(view)).toBe('calendar'))
    expect(back()).toBe(false)
  })

  it('works again after the person returns to the section Back left', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    back()
    await waitFor(() => expect(active(view)).toBe('calendar'))
    open(view, 'agenda')
    expect(back()).toBe(true)
    await waitFor(() => expect(active(view)).toBe('calendar'))
  })

  it('closes a pushed page first, whatever the section', () => {
    const popped: string[] = []
    const opened: string[] = []
    const nav: BackTarget = { isReady: () => true, canGoBack: () => true, goBack: () => void popped.push('pop') }
    expect(handleBack(nav, { active: 'notify', open: (section) => void opened.push(section) })).toBe(true)
    expect(popped).toEqual(['pop'])
    expect(opened).toEqual([])
  })

  it('does not pop a container that is not ready', () => {
    const popped: string[] = []
    const nav: BackTarget = { isReady: () => false, canGoBack: () => true, goBack: () => void popped.push('pop') }
    expect(handleBack(nav, { active: 'calendar', open: () => undefined })).toBe(false)
    expect(popped).toEqual([])
  })
})

describe('what a visit to another section keeps', () => {
  it('the day the calendar was on', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    const today = monthTitle(view)
    fireEvent.click(view.getByTestId('calendar-next'))
    await waitFor(() => expect(monthTitle(view)).not.toBe(today))
    const browsed = monthTitle(view)
    open(view, 'agenda')
    expect(view.queryByTestId('calendar-title')).toBeNull()
    open(view, 'calendar')
    expect(monthTitle(view)).toBe(browsed)
  })

  it('a launch target is not applied again when the person comes back to the Calendar', async () => {
    const date = new Date(NOW.getFullYear(), NOW.getMonth() - 2, 10)
    setHost({ launch: { target: `day:${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-10` } })
    const view = mount()
    await waitFor(() => expect(monthTitle(view)).toContain(date.toLocaleString('en', { month: 'long' })))
    const landed = monthTitle(view)
    fireEvent.click(view.getByTestId('calendar-next'))
    await waitFor(() => expect(monthTitle(view)).not.toBe(landed))
    const browsed = monthTitle(view)
    open(view, 'agenda')
    open(view, 'calendar')
    await later(30)
    expect(monthTitle(view)).toBe(browsed)
  })
})

describe('a launch target', () => {
  it('shows the Calendar, whatever section was left open', async () => {
    hubHolds()
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'notify')
    expect(active(view)).toBe('notify')
    const date = new Date(NOW.getFullYear(), NOW.getMonth() - 2, 10)
    setHost({ launch: { target: `day:${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-10` } })
    await waitFor(() => expect(active(view)).toBe('calendar'))
    await waitFor(() => expect(monthTitle(view)).toContain(date.toLocaleString('en', { month: 'long' })))
  })
})

describe('a launch target that arrives on the Agenda', () => {
  it('opens the event on the Calendar: the Agenda does not take the target for itself', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    await view.findByLabelText(/^Meeting,/)
    setHost({ launch: { target: 'event:e1' } })
    await waitFor(() => expect(active(view)).toBe('calendar'))
    expect(await view.findByTestId('calendar-form-save')).toBeTruthy()
  })
})

describe('the Agenda section', () => {
  it('is titled Agenda, has no view switcher, and lists the days from today', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    open(view, 'agenda')
    expect(view.getAllByText(AGENDA).length).toBeGreaterThan(0)
    expect(view.queryByTestId('calendar-title')).toBeNull()
    expect(await view.findByLabelText(/^Meeting,/)).toBeTruthy()
  })

  it('offers New event, which starts from today even after the calendar was browsed away', async () => {
    const view = mount()
    await view.findByTestId('calendar-title')
    fireEvent.click(await view.findByLabelText(NEW_EVENT))
    const todayStart = (await view.findByTestId('calendar-form-starts')).textContent
    cleanup()
    resetCalendarSections()

    const again = mount()
    await again.findByTestId('calendar-title')
    fireEvent.click(again.getByTestId('calendar-next'))
    fireEvent.click(again.getByTestId('calendar-next'))
    fireEvent.click(await again.findByLabelText(NEW_EVENT))
    const browsedStart = (await again.findByTestId('calendar-form-starts')).textContent
    expect(browsedStart).not.toBe(todayStart)
    cleanup()
    resetCalendarSections()

    const third = mount()
    await third.findByTestId('calendar-title')
    fireEvent.click(third.getByTestId('calendar-next'))
    fireEvent.click(third.getByTestId('calendar-next'))
    open(third, 'agenda')
    fireEvent.click(await third.findByLabelText(NEW_EVENT))
    expect((await third.findByTestId('calendar-form-starts')).textContent).toBe(todayStart)
  })

  it('offers New event on a wide window too, where it has no navigation bar to hold it', async () => {
    setHost({ wide: true })
    const view = mount()
    await view.findByTestId('calendar-panel')
    open(view, 'agenda')
    expect(await view.findByLabelText(NEW_EVENT)).toBeTruthy()
    expect(view.queryByTestId('calendar-panel')).toBeNull()
  })
})

describe('the bar never covers the last row', () => {
  const pad = (view: View): string | null => view.getByTestId('calendar-body').getAttribute('data-pad-bottom')

  it('the week and day grids are padded by what the bar covers', async () => {
    host.stored.set('prefs', JSON.stringify(withView(CALENDAR_PREFS_DEFAULTS, 'week')))
    setHost({ bottomInset: 83 })
    const view = mount()
    await view.findByTestId('calendar-title')
    await waitFor(() => expect(pad(view)).toBe('83'))
  })

  it('the wide month grid too', async () => {
    setHost({ wide: true, bottomInset: 64 })
    const view = mount()
    await view.findByTestId('calendar-panel')
    expect(pad(view)).toBe('64')
  })

  it('the phone month and the agenda are lists that clear the bar themselves: no second padding', async () => {
    setHost({ bottomInset: 83 })
    const view = mount()
    await view.findByTestId('calendar-title')
    expect(pad(view)).toBeNull()
    open(view, 'agenda')
    expect(pad(view)).toBeNull()
  })
})
