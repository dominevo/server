// @vitest-environment jsdom
/**
 * The Notifications page and the page of one calendar, over a hub that answers, is slow, fails or has nothing: what is
 * not known is never drawn as off or empty, a change shows only once the hub confirmed it, and a change that failed
 * says so and leaves the hub's value up.
 */
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { createElement, useEffect, useState } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NotificationsScreen } from '../NotificationsScreen.js'
import { NotifyCalendarScreen } from '../NotifyCalendarScreen.js'
import { CalendarNotifyProvider, useCalendarNotify } from '../calendar-notify-context.js'
import { CalendarPrefsProvider } from '../calendar-prefs-context.js'
import type { CalendarEntry, CalendarNotificationDestination, CalendarNotificationsAnswer, CalendarNotificationsPatch, MyCalendarNotifications } from '../calendar-types.js'
import { CELL, HubError, STRIP, host, resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('react-native-safe-area-context', async () => (await import('./host-stubs/fake-host.js')).safeArea)
vi.mock('@react-navigation/native', async () => (await import('./host-stubs/fake-host.js')).navigation)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const calendar = (id: string, name: string): CalendarEntry => ({ id, name, source: 'addon', enabled: true, writes: ['create', 'update', 'delete'], color: '#336699', defaultColor: '#000000', visible: true })
const CALENDARS = [calendar('family', 'Family'), calendar('work', 'Work'), calendar('waste', 'Waste'), calendar('birthdays', 'Birthdays')]
const minutes = (...values: number[]): { minutesBefore: number }[] => values.map((minutesBefore) => ({ minutesBefore }))

const SETTINGS: MyCalendarNotifications = {
  remindersEnabled: true,
  followed: {
    family: { enabled: true, reminders: minutes(1440, 60) },
    work: { enabled: false, reminders: minutes(15) },
    birthdays: { enabled: true, reminders: [] },
  },
  allDayTime: { daysBefore: 1, minuteOfDay: 1140 },
  mute: null,
  destinationIds: [],
}
const PHONE: CalendarNotificationDestination = { id: 'phone', label: "Alice's phone", kind: 'push' }
/** Without `destinationsComplete`: the answer of a hub that does not say it. */
const answerOf = (settings: MyCalendarNotifications, destinationOptions: CalendarNotificationDestination[] = [PHONE]): CalendarNotificationsAnswer => ({
  settings,
  destinationOptions,
  suggestedReminders: minutes(30),
})

/** A small hub: it holds the settings, merges a patch the way the real one does, and records what it was sent. */
interface FakeHub {
  settings: MyCalendarNotifications
  readonly patches: CalendarNotificationsPatch[]
  reads: number
}
function hubWith(settings: MyCalendarNotifications = SETTINGS): FakeHub {
  const hub: FakeHub = { settings, patches: [], reads: 0 }
  host.hub['calendarsRead.listCalendars'] = CALENDARS
  host.hub['calendarNotifications.getMine'] = () => {
    hub.reads += 1
    return answerOf(hub.settings)
  }
  host.hub['calendarNotifications.setMine'] = (input: unknown) => {
    const patch = input as CalendarNotificationsPatch
    hub.patches.push(patch)
    const followed = { ...hub.settings.followed }
    for (const [id, entry] of Object.entries(patch.followed ?? {})) {
      if (entry === null) delete followed[id]
      else followed[id] = entry
    }
    hub.settings = { ...hub.settings, ...patch, followed }
    return answerOf(hub.settings)
  }
  return hub
}

const NEVER = new Promise<never>(() => undefined)
const wrap = (child: ReturnType<typeof createElement>): ReturnType<typeof createElement> => createElement(CalendarPrefsProvider, null, createElement(CalendarNotifyProvider, null, child))
const page = (): ReturnType<typeof render> => render(wrap(createElement(NotificationsScreen)))

function OpenCalendar({ id }: { readonly id: string }): ReturnType<typeof createElement> {
  const { openCalendar } = useCalendarNotify()
  useEffect(() => openCalendar(id), [id, openCalendar])
  return createElement(NotifyCalendarScreen)
}
const calendarPage = (id: string): ReturnType<typeof render> => render(wrap(createElement(OpenCalendar, { id })))

const checked = (el: HTMLElement): boolean => el.getAttribute('aria-checked') === 'true'
const disabled = (el: HTMLElement): boolean => el.closest('[aria-disabled="true"]') !== null

beforeEach(resetHost)
afterEach(cleanup)

describe('the Notifications page: what it knows', () => {
  it('draws placeholders, and no switch, until the hub answers', async () => {
    hubWith()
    host.hub['calendarNotifications.getMine'] = () => NEVER
    const view = page()
    await act(async () => undefined)
    expect(view.queryByTestId('calendar-notify-loading')).not.toBeNull()
    expect(view.queryByTestId('calendar-notify-reminders')).toBeNull()
    expect(view.queryByText('Does not notify me')).toBeNull()
  })

  it('says a failed read and reads again on Retry', async () => {
    const hub = hubWith()
    const read = host.hub['calendarNotifications.getMine']
    host.hub['calendarNotifications.getMine'] = () => {
      throw new Error('offline')
    }
    const view = page()
    await view.findByText('Notifications not available')
    expect(view.queryByTestId('calendar-notify-reminders')).toBeNull()
    host.hub['calendarNotifications.getMine'] = read
    fireEvent.click(view.getByText('Retry'))
    await view.findByTestId('calendar-notify-reminders')
    expect(hub.reads).toBe(1)
  })

  it('a hub without calendar notifications says so', async () => {
    host.hub['calendarsRead.listCalendars'] = CALENDARS
    const view = page()
    await view.findByText('No calendar notifications')
  })

  it('shows the hub values: the switch, the all-day time, the destinations and each calendar in one line', async () => {
    hubWith()
    const view = page()
    expect(checked(await view.findByTestId('calendar-notify-reminders'))).toBe(true)
    expect(view.getByTestId('calendar-notify-allday').textContent).toContain('Evening before, ')
    expect(view.getByTestId('calendar-notify-destinations').textContent).toContain('None chosen')
    expect(view.getByTestId('calendar-notify-mute').textContent).toContain('No')
    await waitFor(() => expect(view.getByTestId('calendar-notify-summary-family').textContent).toBe('1 day and 1 hour before'))
    expect(view.getByTestId('calendar-notify-summary-work').textContent).toBe('Does not notify me')
    expect(view.getByTestId('calendar-notify-summary-waste').textContent).toBe('Does not notify me')
    expect(view.getByTestId('calendar-notify-summary-birthdays').textContent).toBe('All-day events only')
    expect(checked(view.getByTestId('calendar-notify-follow-family'))).toBe(true)
    expect(checked(view.getByTestId('calendar-notify-follow-work'))).toBe(false)
  })

  it('a hub with no calendars says so, and keeps the person settings', async () => {
    hubWith()
    host.hub['calendarsRead.listCalendars'] = []
    const view = page()
    await view.findByText('No calendars')
    expect(view.queryByTestId('calendar-notify-reminders')).not.toBeNull()
  })

  it('calendars that have not come are a placeholder, never "does not notify me"', async () => {
    hubWith()
    host.hub['calendarsRead.listCalendars'] = () => NEVER
    const view = page()
    await view.findByTestId('calendar-notify-reminders')
    expect(view.queryByTestId('calendar-notify-calendars-loading')).not.toBeNull()
    expect(view.queryByText('Does not notify me')).toBeNull()
    expect(view.queryByText('No calendars')).toBeNull()
  })

  it('with no destination to choose, the row says why and opens nothing', async () => {
    hubWith()
    host.hub['calendarNotifications.getMine'] = () => answerOf(SETTINGS, [])
    const view = page()
    const row = await view.findByTestId('calendar-notify-destinations')
    expect(row.textContent).toContain('None of your devices can receive notifications yet.')
    expect(disabled(row)).toBe(true)
  })

  it('a calendar that no longer exists does not break the page', async () => {
    hubWith({ ...SETTINGS, followed: { ...SETTINGS.followed, ghost: { enabled: true, reminders: minutes(5) } } })
    const view = page()
    await view.findByTestId('calendar-notify-summary-family')
    expect(view.queryByTestId('calendar-notify-summary-ghost')).toBeNull()
  })

  it('a chosen device the hub no longer offers is counted, never read as none chosen', async () => {
    hubWith({ ...SETTINGS, destinationIds: ['gone'] })
    const view = page()
    const row = await view.findByTestId('calendar-notify-destinations')
    expect(row.textContent).toContain('1')
    expect(row.textContent).not.toContain('None chosen')
  })

  it('a hub that does not have the procedure is a hub without the feature, not a failure', async () => {
    hubWith()
    host.hub['calendarNotifications.getMine'] = () => {
      throw new HubError('NOT_FOUND', 'any words')
    }
    const view = page()
    await view.findByText('No calendar notifications')
    expect(view.queryByText('Retry')).toBeNull()
  })

  it('any other refusal stays a failure to retry, whatever its words say', async () => {
    hubWith()
    host.hub['calendarNotifications.getMine'] = () => {
      throw new HubError('PRECONDITION_FAILED', 'No procedure found on path "calendarNotifications.getMine"')
    }
    const view = page()
    await view.findByText('Notifications not available')
    expect(view.queryByText('Retry')).not.toBeNull()
  })
})

describe('opening a page reads the hub again', () => {
  function Reopening({ child }: { readonly child: () => ReturnType<typeof createElement> }): ReturnType<typeof createElement> {
    const [open, setOpen] = useState(true)
    return createElement('div', null, createElement('button', { 'data-testid': 'toggle', onClick: () => setOpen(!open) }), open ? child() : null)
  }
  const off = { ...SETTINGS, remindersEnabled: false }

  it('the Notifications page shows what changed elsewhere, with the known values up meanwhile', async () => {
    const hub = hubWith()
    const view = render(wrap(createElement(Reopening, { child: () => createElement(NotificationsScreen) })))
    expect(checked(await view.findByTestId('calendar-notify-reminders'))).toBe(true)
    fireEvent.click(view.getByTestId('toggle'))
    hub.settings = off
    fireEvent.click(view.getByTestId('toggle'))
    expect(view.queryByTestId('calendar-notify-loading')).toBeNull()
    expect(checked(view.getByTestId('calendar-notify-reminders'))).toBe(true)
    await waitFor(() => expect(checked(view.getByTestId('calendar-notify-reminders'))).toBe(false))
    expect(hub.reads).toBe(2)
  })

  it('a calendar page does too', async () => {
    const hub = hubWith()
    const view = render(wrap(createElement(Reopening, { child: () => createElement(OpenCalendar, { id: 'family' }) })))
    await view.findByText('1 day before')
    fireEvent.click(view.getByTestId('toggle'))
    hub.settings = { ...SETTINGS, followed: { ...SETTINGS.followed, family: { enabled: true, reminders: minutes(5) } } }
    const read = host.hub['calendarNotifications.getMine']
    let land: () => void = () => undefined
    host.hub['calendarNotifications.getMine'] = () => new Promise((resolve) => (land = () => resolve(typeof read === 'function' ? read() : read)))
    fireEvent.click(view.getByTestId('toggle'))
    // While the hub is asked, the list known so far is up.
    await view.findByText('1 day before')
    await act(async () => land())
    await view.findByText('5 minutes before')
  })

  it('a read that fails on opening keeps the known values', async () => {
    hubWith()
    const view = render(wrap(createElement(Reopening, { child: () => createElement(NotificationsScreen) })))
    await view.findByTestId('calendar-notify-reminders')
    fireEvent.click(view.getByTestId('toggle'))
    const failed = vi.fn(() => {
      throw new Error('offline')
    })
    host.hub['calendarNotifications.getMine'] = failed
    fireEvent.click(view.getByTestId('toggle'))
    await waitFor(() => expect(failed).toHaveBeenCalled())
    await act(async () => undefined)
    expect(view.queryByTestId('calendar-notify-reminders')).not.toBeNull()
  })

  it('a read begun before a change does not undo it', async () => {
    hubWith()
    const view = render(wrap(createElement(Reopening, { child: () => createElement(NotificationsScreen) })))
    await view.findByTestId('calendar-notify-reminders')
    fireEvent.click(view.getByTestId('toggle'))
    let land: (answer: CalendarNotificationsAnswer) => void = () => undefined
    host.hub['calendarNotifications.getMine'] = () => new Promise<CalendarNotificationsAnswer>((resolve) => (land = resolve))
    fireEvent.click(view.getByTestId('toggle'))
    fireEvent.click(view.getByTestId('calendar-notify-reminders'))
    await waitFor(() => expect(checked(view.getByTestId('calendar-notify-reminders'))).toBe(false))
    await act(async () => land(answerOf({ ...SETTINGS, mute: { untilMs: null } })))
    expect(checked(view.getByTestId('calendar-notify-reminders'))).toBe(false)
  })
})

describe('the Notifications page: changes', () => {
  it('the master switch sends its own field only', async () => {
    const hub = hubWith()
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-reminders'))
    await waitFor(() => expect(checked(view.getByTestId('calendar-notify-reminders'))).toBe(false))
    expect(hub.patches).toEqual([{ remindersEnabled: false }])
  })

  it('a calendar followed for the first time starts from the reminders the hub suggests', async () => {
    const hub = hubWith()
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-follow-waste'))
    await waitFor(() => expect(view.getByTestId('calendar-notify-summary-waste').textContent).toBe('30 minutes before'))
    expect(hub.patches).toEqual([{ followed: { waste: { enabled: true, reminders: minutes(30) } } }])
    expect(host.navigated).toEqual([])
  })

  it('switching a calendar off keeps its reminders on the hub', async () => {
    const hub = hubWith()
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-follow-family'))
    await waitFor(() => expect(view.getByTestId('calendar-notify-summary-family').textContent).toBe('Does not notify me'))
    expect(hub.patches).toEqual([{ followed: { family: { enabled: false, reminders: minutes(1440, 60) } } }])
  })

  it('a switch moves only once the hub has confirmed', async () => {
    hubWith()
    let confirm: (answer: CalendarNotificationsAnswer) => void = () => undefined
    host.hub['calendarNotifications.setMine'] = () => new Promise<CalendarNotificationsAnswer>((resolve) => (confirm = resolve))
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-follow-waste'))
    await act(async () => undefined)
    expect(checked(view.getByTestId('calendar-notify-follow-waste'))).toBe(false)
    await act(async () => confirm(answerOf({ ...SETTINGS, followed: { ...SETTINGS.followed, waste: { enabled: true, reminders: minutes(30) } } })))
    expect(checked(view.getByTestId('calendar-notify-follow-waste'))).toBe(true)
  })

  it('a change that fails says so, shows the hub value and reads the hub again', async () => {
    const hub = hubWith()
    host.hub['calendarNotifications.setMine'] = () => {
      throw new Error('refused')
    }
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-follow-waste'))
    await view.findByTestId('calendar-notify-save-failed')
    expect(checked(view.getByTestId('calendar-notify-follow-waste'))).toBe(false)
    expect(view.getByTestId('calendar-notify-summary-waste').textContent).toBe('Does not notify me')
    await waitFor(() => expect(hub.reads).toBe(2))
  })

  it('after a lost answer, a hub that says what it said at first puts that value back', async () => {
    const hub = hubWith()
    const view = page()
    // The first change lands, so what is shown differs from the first read.
    fireEvent.click(await view.findByTestId('calendar-notify-reminders'))
    await waitFor(() => expect(checked(view.getByTestId('calendar-notify-reminders'))).toBe(false))
    // The second reaches the hub, which goes back to its first state, but its answer is lost.
    host.hub['calendarNotifications.setMine'] = () => {
      hub.settings = SETTINGS
      throw new Error('answer lost')
    }
    fireEvent.click(view.getByTestId('calendar-notify-reminders'))
    await view.findByTestId('calendar-notify-save-failed')
    await waitFor(() => expect(checked(view.getByTestId('calendar-notify-reminders'))).toBe(true))
  })

  it('the line of a failed change goes once a change is saved', async () => {
    const hub = hubWith()
    const write = host.hub['calendarNotifications.setMine']
    host.hub['calendarNotifications.setMine'] = () => {
      throw new Error('refused')
    }
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-reminders'))
    await view.findByTestId('calendar-notify-save-failed')
    host.hub['calendarNotifications.setMine'] = write
    fireEvent.click(view.getByTestId('calendar-notify-reminders'))
    await waitFor(() => expect(view.queryByTestId('calendar-notify-save-failed')).toBeNull())
    expect(hub.patches).toEqual([{ remindersEnabled: false }])
  })

  it('mute sends the mute alone, and the row reads it back', async () => {
    const hub = hubWith()
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-mute'))
    fireEvent.click(view.getByText('Until I turn it back on'))
    await waitFor(() => expect(view.getByTestId('calendar-notify-mute').textContent).toContain('Until I turn it back on'))
    expect(hub.patches).toEqual([{ mute: { untilMs: null } }])
  })

  it('the all-day time is staged in its sheet and sent whole on Done', async () => {
    const hub = hubWith()
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-allday'))
    fireEvent.click(view.getByText('Same day'))
    fireEvent.click(view.getByText('08'))
    expect(hub.patches).toEqual([])
    fireEvent.click(view.getByTestId('calendar-notify-allday-done'))
    await waitFor(() => expect(view.getByTestId('calendar-notify-allday').textContent).toContain('Same day, '))
    expect(hub.patches).toEqual([{ allDayTime: { daysBefore: 0, minuteOfDay: 480 } }])
  })

  it('the destinations are sent once, when the sheet closes with a different choice', async () => {
    const hub = hubWith()
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-destinations'))
    fireEvent.click(view.getByTestId('calendar-notify-destinations-sheet-phone'))
    expect(hub.patches).toEqual([])
    fireEvent.click(view.getByTestId('calendar-notify-destinations-sheet-done'))
    await waitFor(() => expect(view.getByTestId('calendar-notify-destinations').textContent).toContain('1'))
    expect(hub.patches).toEqual([{ destinationIds: ['phone'] }])
  })

  it('with none chosen, a warning says nothing is sent and opens the picker, where no device is said to receive', async () => {
    const hub = hubWith()
    const view = page()
    const warning = await view.findByTestId('calendar-notify-nothing-sent')
    expect(warning.textContent).toContain('No reminder is sent')
    fireEvent.click(warning)
    expect(view.getByTestId('calendar-notify-destinations-sheet-phone').textContent).toBe("Alice's phone")
    fireEvent.click(view.getByTestId('calendar-notify-destinations-sheet-phone'))
    fireEvent.click(view.getByTestId('calendar-notify-destinations-sheet-done'))
    await waitFor(() => expect(view.queryByTestId('calendar-notify-nothing-sent')).toBeNull())
    expect(hub.patches).toEqual([{ destinationIds: ['phone'] }])
  })

  it('with every chosen device unavailable, the warning says so and opens the picker', async () => {
    hubWith({ ...SETTINGS, destinationIds: ['gone'] })
    const view = page()
    const warning = await view.findByTestId('calendar-notify-nothing-sent')
    expect(warning.textContent).toContain('not available')
    fireEvent.click(warning)
    expect(view.queryByTestId('calendar-notify-destinations-sheet-gone')).not.toBeNull()
  })

  it('one chosen device still available, or reminders switched off: no warning', async () => {
    hubWith({ ...SETTINGS, destinationIds: ['phone', 'gone'] })
    const some = page()
    await some.findByTestId('calendar-notify-destinations')
    expect(some.queryByTestId('calendar-notify-nothing-sent')).toBeNull()
    cleanup()
    hubWith({ ...SETTINGS, remindersEnabled: false })
    const off = page()
    await off.findByTestId('calendar-notify-destinations')
    expect(off.queryByTestId('calendar-notify-nothing-sent')).toBeNull()
  })

  it('with nothing to choose from, the warning still says nothing is sent, and is not a button', async () => {
    hubWith()
    host.hub['calendarNotifications.getMine'] = () => answerOf(SETTINGS, [])
    const view = page()
    const warning = await view.findByTestId('calendar-notify-nothing-sent')
    expect(warning.textContent).toContain('No reminder is sent')
    expect(warning.getAttribute('role')).not.toBe('button')
    fireEvent.click(warning)
    expect(view.queryByTestId('calendar-notify-destinations-sheet')).toBeNull()
  })

  it('with the chosen device switched off, the warning shows and the picker keeps it, marked', async () => {
    const settings = { ...SETTINGS, destinationIds: ['phone'] }
    hubWith(settings)
    host.hub['calendarNotifications.getMine'] = () => ({ ...answerOf(settings, [{ ...PHONE, enabled: false }]), destinationsComplete: true })
    const view = page()
    const warning = await view.findByTestId('calendar-notify-nothing-sent')
    expect(warning.textContent).toContain('switched off or not available')
    fireEvent.click(warning)
    expect(view.getByTestId('calendar-notify-destinations-sheet-phone').textContent).toBe("Alice's phoneNotifications switched off")
  })

  it('while not every device could be read, a chosen one that is missing is not called unavailable, nor is nothing said to be sent', async () => {
    const settings = { ...SETTINGS, destinationIds: ['away'] }
    hubWith(settings)
    host.hub['calendarNotifications.getMine'] = () => ({ ...answerOf(settings), destinationsComplete: false })
    const view = page()
    const row = await view.findByTestId('calendar-notify-destinations')
    expect(view.queryByTestId('calendar-notify-nothing-sent')).toBeNull()
    expect(row.textContent).toContain('Some devices cannot be checked right now.')
    fireEvent.click(row)
    expect(view.getByTestId('calendar-notify-destinations-sheet-away').textContent).toBe('Device that cannot be checked right now')
  })

  it('while not every device could be read, none chosen and a chosen one switched off still warn', async () => {
    hubWith()
    host.hub['calendarNotifications.getMine'] = () => ({ ...answerOf(SETTINGS), destinationsComplete: false })
    const none = page()
    expect((await none.findByTestId('calendar-notify-nothing-sent')).textContent).toContain('you have not chosen')
    cleanup()
    host.hub['calendarNotifications.getMine'] = () => ({ ...answerOf({ ...SETTINGS, destinationIds: ['phone'] }, [{ ...PHONE, enabled: false }]), destinationsComplete: false })
    const off = page()
    expect((await off.findByTestId('calendar-notify-nothing-sent')).textContent).toContain('switched off or not available')
    expect(off.getByTestId('calendar-notify-destinations').textContent).not.toContain('cannot be checked')
  })

  it('while not every device could be read, an empty list is not "none of your devices"; none chosen is still said, with nothing to tap', async () => {
    hubWith()
    host.hub['calendarNotifications.getMine'] = () => ({ ...answerOf(SETTINGS, []), destinationsComplete: false })
    const view = page()
    const row = await view.findByTestId('calendar-notify-destinations')
    const warning = view.getByTestId('calendar-notify-nothing-sent')
    expect(warning.textContent).toBe('No reminder is sent: you have not chosen where to receive them.')
    expect(warning.getAttribute('role')).not.toBe('button')
    expect(row.textContent).toContain('Some devices cannot be checked right now.')
    expect(row.textContent).not.toContain('None')
  })

  it('a device the hub no longer offers travels with a change of the others, and can be removed', async () => {
    const hub = hubWith({ ...SETTINGS, destinationIds: ['gone'] })
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-destinations'))
    expect(view.getByTestId('calendar-notify-destinations-sheet-gone').textContent).toContain('Unavailable device')
    fireEvent.click(view.getByTestId('calendar-notify-destinations-sheet-phone'))
    fireEvent.click(view.getByTestId('calendar-notify-destinations-sheet-done'))
    await waitFor(() => expect(view.getByTestId('calendar-notify-destinations').textContent).toContain('2'))
    fireEvent.click(view.getByTestId('calendar-notify-destinations'))
    fireEvent.click(view.getByTestId('calendar-notify-destinations-sheet-gone'))
    fireEvent.click(view.getByTestId('calendar-notify-destinations-sheet-done'))
    await waitFor(() => expect(view.getByTestId('calendar-notify-destinations').textContent).toContain('1'))
    expect(hub.patches).toEqual([{ destinationIds: ['gone', 'phone'] }, { destinationIds: ['phone'] }])
  })

  it('a saved device can be removed even when the hub offers none', async () => {
    const hub = hubWith({ ...SETTINGS, destinationIds: ['gone'] })
    host.hub['calendarNotifications.getMine'] = () => answerOf(hub.settings, [])
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-destinations'))
    fireEvent.click(view.getByTestId('calendar-notify-destinations-sheet-gone'))
    fireEvent.click(view.getByTestId('calendar-notify-destinations-sheet-done'))
    await waitFor(() => expect(hub.patches).toEqual([{ destinationIds: [] }]))
  })

  it('closing the destinations unchanged sends nothing', async () => {
    const hub = hubWith()
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-destinations'))
    fireEvent.click(view.getByTestId('calendar-notify-destinations-sheet-done'))
    await act(async () => undefined)
    expect(hub.patches).toEqual([])
  })

  it('a calendar row opens that calendar page', async () => {
    hubWith()
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-row-family'))
    expect(host.navigated).toEqual(['NotifyCalendar'])
  })

  it('the row button says the calendar and its reminders, shows the press, and ends where the switch zone starts', async () => {
    host.measured = true
    hubWith()
    const view = page()
    const row = await view.findByTestId('calendar-notify-row-family')
    expect(row.getAttribute('aria-label')).toBe('Reminders of Family, 1 day and 1 hour before')
    // Label, switch, then the mark the row measures: the third child of the fake row.
    await waitFor(() => expect(row.getAttribute('data-width')).toBe(String(2 * CELL)))
    const painted = (): string | null | undefined => row.parentElement?.getAttribute('data-bg')
    expect(painted()).toBeNull()
    fireEvent.mouseDown(row)
    expect(painted()).toBe('token:surfaceHover')
    fireEvent.mouseUp(row)
    expect(painted()).toBeNull()
  })

  it('the all-day sheet opens with the chosen hour in view', async () => {
    host.measured = true
    hubWith()
    const view = page()
    fireEvent.click(await view.findByTestId('calendar-notify-allday'))
    // 19:00: the twentieth chip, centred; the first minute chip needs no scroll.
    expect(host.scrolled).toEqual([19 * CELL + CELL / 2 - STRIP / 2, 0])
    fireEvent.click(view.getByText('03'))
    expect(host.scrolled.length).toBe(2)
  })
})

describe('the page of one calendar', () => {
  it('lists my reminders, and removing one sends the rest with the switch as it is', async () => {
    const hub = hubWith()
    const view = calendarPage('family')
    await view.findByText('1 day before')
    expect(view.queryByText('1 hour before')).not.toBeNull()
    fireEvent.click(view.getByTestId('calendar-notify-reminder-remove-1440'))
    await waitFor(() => expect(view.queryByText('1 day before')).toBeNull())
    expect(hub.patches).toEqual([{ followed: { family: { enabled: true, reminders: minutes(60) } } }])
  })

  it('a switch tapped while a removal is on its way does not bring the removed reminder back', async () => {
    const hub = hubWith()
    const write = host.hub['calendarNotifications.setMine']
    let release: () => void = () => undefined
    const held = new Promise<void>((resolve) => (release = resolve))
    host.hub['calendarNotifications.setMine'] = async (input: unknown) => {
      await held
      return typeof write === 'function' ? write(input) : write
    }
    const view = calendarPage('family')
    fireEvent.click(await view.findByTestId('calendar-notify-reminder-remove-60'))
    fireEvent.click(view.getByTestId('calendar-notify-calendar-follow'))
    await act(async () => release())
    await waitFor(() => expect(hub.patches.length).toBe(2))
    expect(hub.settings.followed['family']).toEqual({ enabled: false, reminders: minutes(1440) })
  })

  it('adding one offers the notices not in the list and sends the list in order', async () => {
    const hub = hubWith()
    const view = calendarPage('family')
    fireEvent.click(await view.findByTestId('calendar-notify-reminder-add'))
    const menu = view.getByRole('menu')
    expect(menu.textContent).not.toContain('1 hour before')
    fireEvent.click(view.getByText('2 hours before'))
    await view.findByTestId('calendar-notify-reminder-120')
    expect(hub.patches).toEqual([{ followed: { family: { enabled: true, reminders: minutes(1440, 120, 60) } } }])
  })

  it('a calendar never followed shows the switch only, and switching on starts from the hub suggestion', async () => {
    const hub = hubWith()
    const view = calendarPage('waste')
    expect(checked(await view.findByTestId('calendar-notify-calendar-follow'))).toBe(false)
    expect(view.queryByTestId('calendar-notify-reminder-add')).toBeNull()
    fireEvent.click(view.getByTestId('calendar-notify-calendar-follow'))
    await view.findByText('30 minutes before')
    expect(hub.patches).toEqual([{ followed: { waste: { enabled: true, reminders: minutes(30) } } }])
  })

  it('a calendar switched off still shows the reminders it kept', async () => {
    hubWith()
    const view = calendarPage('work')
    expect(checked(await view.findByTestId('calendar-notify-calendar-follow'))).toBe(false)
    expect(view.queryByText('15 minutes before')).not.toBeNull()
  })

  it('a calendar the hub no longer lists says so', async () => {
    hubWith()
    const view = calendarPage('ghost')
    await view.findByText('Calendar not found')
    expect(view.queryByTestId('calendar-notify-calendar-follow')).toBeNull()
  })

  it('a failed change says so and leaves the list as the hub holds it', async () => {
    hubWith()
    host.hub['calendarNotifications.setMine'] = () => {
      throw new Error('refused')
    }
    const view = calendarPage('family')
    fireEvent.click(await view.findByTestId('calendar-notify-reminder-remove-60'))
    await view.findByTestId('calendar-notify-save-failed')
    expect(view.queryByText('1 hour before')).not.toBeNull()
  })
})
