// @vitest-environment jsdom
/**
 * A calendar the hub lists but cannot read is SAID, never drawn as an empty one (planning#1474): the row of the
 * Calendars list, the one line under the nav row (phone: a button to the Calendars page; wide: plain text), and the
 * empty texts of every view. A hidden or hub-disabled calendar never raises the line.
 */
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CalendarPrefsProvider } from '../calendar-prefs-context.js'
import { CALENDAR_PREFS_DEFAULTS, withHidden, withMonthMode, withView } from '../calendar-prefs.js'
import { CalendarScreen } from '../CalendarScreen.js'
import { CalendarsScreen } from '../CalendarsScreen.js'
import { ENGLISH, host, resetHost, setHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock(
  'react-native-safe-area-context',
  async () => (await import('./host-stubs/fake-host.js')).safeArea,
)
vi.mock(
  '@react-navigation/native',
  async () => (await import('./host-stubs/fake-host.js')).navigation,
)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const cal = (id: string, name: string, over: Record<string, unknown> = {}): object => ({
  id,
  name,
  source: 'addon',
  enabled: true,
  writes: [],
  color: '#336699',
  defaultColor: '#336699',
  visible: true,
  ...over,
})
const SIGN_IN = { reason: 'sign-in-required', detail: 'secret detail' }
const DOWN = { reason: 'unreachable' }
const text = (key: string, vars: Record<string, string | number> = {}): string =>
  (ENGLISH[key] ?? key).replace(/\{\{(\w+)\}\}/g, (_m, n: string) => String(vars[n] ?? ''))

function hub(calendars: readonly object[], events: readonly object[] = []): void {
  host.hub = { 'calendarsRead.listCalendars': calendars, 'calendarsRead.listEvents': events }
}
const prefs = (value: unknown): void => void host.stored.set('prefs', JSON.stringify(value))
const within = (screen: typeof CalendarScreen): ReactNode =>
  createElement(CalendarPrefsProvider, null, createElement(screen))
const mountScreen = (): ReturnType<typeof render> => render(within(CalendarScreen))
const mountAgenda = (): ReturnType<typeof render> => render(createElement(CalendarPrefsProvider, null, createElement(CalendarScreen, { mode: 'agenda' })))
const mountList = (): ReturnType<typeof render> => render(within(CalendarsScreen))
const LINE = 'calendar-blocked-line'

beforeEach(() => resetHost())
afterEach(cleanup)

describe('the Calendars list row', () => {
  it('says a calendar needs a new sign-in, and is not also read-only', async () => {
    hub([cal('a', 'Family', { readBlocked: SIGN_IN })])
    const view = mountList()
    expect((await view.findByTestId('calendar-blocked-a')).textContent).toBe(
      text('v2.calendarApp.blocked.rowSignIn'),
    )
    expect(view.getByTestId('row-description').textContent).not.toContain(
      text('v2.calendarApp.readOnly.badge'),
    )
    expect(view.queryByText('secret detail')).toBeNull()
  })
  it('says a calendar cannot be read right now', async () => {
    hub([cal('a', 'Family', { readBlocked: DOWN })])
    expect((await mountList().findByTestId('calendar-blocked-a')).textContent).toBe(
      text('v2.calendarApp.blocked.rowUnreachable'),
    )
  })
  it('reads an unknown reason as unreachable', async () => {
    hub([cal('a', 'Family', { readBlocked: { reason: 'brand-new' } })])
    expect((await mountList().findByTestId('calendar-blocked-a')).textContent).toBe(
      text('v2.calendarApp.blocked.rowUnreachable'),
    )
  })
  it('replaces the reconnect text, never both', async () => {
    hub([
      cal('a', 'Family', { readBlocked: DOWN, writesBlocked: { reason: 'reconnect-required' } }),
    ])
    const view = mountList()
    await view.findByTestId('calendar-blocked-a')
    expect(view.queryByText(text('v2.calendarApp.readOnly.reconnect-required'))).toBeNull()
  })
  it('keeps the read-only badge and the reconnect text on a calendar that can be read', async () => {
    hub([cal('a', 'Family', { writesBlocked: { reason: 'reconnect-required' } })])
    const view = mountList()
    expect(await view.findByText(text('v2.calendarApp.readOnly.reconnect-required'))).toBeTruthy()
    expect(view.getByTestId('row-description').textContent).toContain(
      text('v2.calendarApp.readOnly.badge'),
    )
    expect(view.queryByTestId('calendar-blocked-a')).toBeNull()
  })
})

describe('the line under the nav row', () => {
  it('is absent when every calendar can be read', async () => {
    hub([cal('a', 'Family')])
    const view = mountScreen()
    await view.findByTestId('calendar-title')
    await waitFor(() => expect(view.queryByTestId('calendar-loading')).toBeNull())
    expect(view.queryByTestId(LINE)).toBeNull()
  })
  it('names the one calendar that needs a sign-in', async () => {
    hub([cal('a', 'Family'), cal('b', 'Work', { readBlocked: SIGN_IN })])
    expect((await mountScreen().findByTestId(LINE)).textContent).toBe(
      text('v2.calendarApp.blocked.lineSignIn_one', { name: 'Work' }),
    )
  })
  it('counts several, and speaks of the sign-in ones when the reasons are mixed', async () => {
    hub([
      cal('a', 'Family', { readBlocked: DOWN }),
      cal('b', 'Work', { readBlocked: SIGN_IN }),
      cal('c', 'Home', { readBlocked: SIGN_IN }),
    ])
    expect((await mountScreen().findByTestId(LINE)).textContent).toBe(
      text('v2.calendarApp.blocked.lineSignIn_other', { count: 2 }),
    )
  })
  it('speaks of the unreachable ones when none needs a sign-in', async () => {
    hub([cal('a', 'Family', { readBlocked: DOWN }), cal('c', 'Home', { readBlocked: DOWN })])
    expect((await mountScreen().findByTestId(LINE)).textContent).toBe(
      text('v2.calendarApp.blocked.lineUnreachable_other', { count: 2 }),
    )
  })
  it('is there in every view and both month modes', async () => {
    hub([cal('a', 'Family', { readBlocked: DOWN })])
    for (const next of [
      withView(CALENDAR_PREFS_DEFAULTS, 'week'),
      withView(CALENDAR_PREFS_DEFAULTS, 'day'),
      withMonthMode(CALENDAR_PREFS_DEFAULTS, 'expanded'),
      CALENDAR_PREFS_DEFAULTS,
    ]) {
      prefs(next)
      const view = mountScreen()
      expect(await view.findByTestId(LINE)).toBeTruthy()
      view.unmount()
    }
  })
  it('is not raised by a calendar hidden on this device', async () => {
    hub([cal('a', 'Family'), cal('b', 'Work', { readBlocked: SIGN_IN })])
    prefs(withHidden(CALENDAR_PREFS_DEFAULTS, 'b', true))
    const view = mountScreen()
    await waitFor(() => expect(view.queryByTestId('calendar-loading')).toBeNull())
    await view.findByTestId('calendar-title')
    expect(view.queryByTestId(LINE)).toBeNull()
  })
  it('is not raised by a calendar disabled on the hub', async () => {
    hub([cal('a', 'Family'), cal('b', 'Work', { readBlocked: SIGN_IN, enabled: false })])
    const view = mountScreen()
    await view.findByTestId('calendar-title')
    await waitFor(() => expect(view.queryByTestId('calendar-loading')).toBeNull())
    expect(view.queryByTestId(LINE)).toBeNull()
  })
  it('is a button on the phone, and is there in the Agenda too', async () => {
    hub([cal('a', 'Family', { readBlocked: DOWN })])
    expect((await mountScreen().findByTestId(LINE)).getAttribute('role')).toBe('button')
    cleanup()
    expect((await mountAgenda().findByTestId(LINE)).getAttribute('role')).toBe('button')
  })
  it('is plain text on the wide layout, where the list is beside it', async () => {
    setHost({ wide: true })
    hub([cal('a', 'Family', { readBlocked: DOWN })])
    const view = mountScreen()
    const line = await view.findByTestId(LINE)
    expect(line.getAttribute('role')).toBeNull()
    fireEvent.click(line)
    expect(host.navigated).toEqual([])
  })
})

describe('an empty view is not "nothing" when a shown calendar is blocked', () => {
  const BODY = ENGLISH['v2.calendarApp.emptyBlocked.body'] ?? ''
  it('says so in the agenda', async () => {
    hub([cal('a', 'Family', { readBlocked: DOWN })])
    expect((await mountAgenda().findByTestId('calendar-empty-agenda')).textContent).toContain(BODY)
  })
  it('says so in the month day list', async () => {
    hub([cal('a', 'Family', { readBlocked: DOWN })])
    expect((await mountScreen().findByTestId('calendar-empty-day')).textContent).toContain(BODY)
  })
  it('says so in the day sheet', async () => {
    hub([cal('a', 'Family', { readBlocked: DOWN })])
    prefs(withMonthMode(CALENDAR_PREFS_DEFAULTS, 'expanded'))
    const view = mountScreen()
    const today = new Date()
    fireEvent.click(
      await view.findByTestId(
        `calendar-day-${new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()}`,
      ),
    )
    expect((await view.findByTestId('calendar-day-sheet-empty')).textContent).toContain(BODY)
  })
  it('keeps the plain empty texts when nothing shown is blocked', async () => {
    hub([cal('a', 'Family'), cal('b', 'Work', { readBlocked: DOWN })])
    prefs(withHidden(CALENDAR_PREFS_DEFAULTS, 'b', true))
    const view = mountAgenda()
    expect((await view.findByTestId('calendar-empty-agenda')).textContent).toContain(
      ENGLISH['v2.calendarApp.emptyAgenda.body'],
    )
    expect(view.queryByText(BODY)).toBeNull()
  })
})
