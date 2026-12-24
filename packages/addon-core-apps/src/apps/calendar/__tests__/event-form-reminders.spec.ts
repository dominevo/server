// @vitest-environment jsdom
/**
 * The reminders of one event: what the form shows (the event's own list, or the person's own for that calendar), what
 * a change sends to the hub, and the way into the Notifications page.
 */
import { cleanup, fireEvent, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { isFormDirty, newEventState, personalReminders, stateFromEvent, toDraft, toUpdateDraft, type EventFormState } from '../calendar-form-model.js'
import { CalendarNotifyProvider } from '../calendar-notify-context.js'
import type { CalendarEntry, CalendarEvent, MyCalendarNotifications } from '../calendar-types.js'
import { EventFormSheet } from '../EventFormSheet.js'
import { NotifyEntryRow } from '../NotifyEntryRow.js'
import { HubError, host, resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('react-native-safe-area-context', async () => (await import('./host-stubs/fake-host.js')).safeArea)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const HOUR_MS = 3_600_000
const START = new Date(2026, 5, 10, 9).getTime()
const TIMED: CalendarEvent = { id: 'e1', calendarId: 'family', title: 'Dentist', startMs: START, endMs: START + HOUR_MS }
const ALL_DAY: CalendarEvent = { id: 'e2', calendarId: 'family', title: 'Holiday', startMs: Date.UTC(2026, 5, 10), endMs: Date.UTC(2026, 5, 11), allDay: true }
const calendar = (id: string, name: string): CalendarEntry => ({ id, name, source: 'addon', enabled: true, writes: ['create', 'update', 'delete'], color: '#336699', defaultColor: '#000000', visible: true })
const CALENDARS = [calendar('family', 'Family'), calendar('waste', 'Waste')]
const FOLLOWED: MyCalendarNotifications['followed'] = { family: { enabled: true, reminders: [{ minutesBefore: 60 }] } }
const noop = (): void => undefined

beforeEach(resetHost)
afterEach(cleanup)

describe('the reminder fields of a draft', () => {
  it('a new timed event with no list of its own sends none: each person keeps their own', () => {
    expect(toDraft(stateFromEvent(TIMED))).not.toHaveProperty('reminders')
    expect(toDraft(stateFromEvent(TIMED))).not.toHaveProperty('allDayReminder')
  })

  it('a new timed event sends the list it was given, an empty one included', () => {
    expect(toDraft({ ...stateFromEvent(TIMED), reminders: [30, 0] }).reminders).toEqual([{ minutesBefore: 30 }, { minutesBefore: 0 }])
    expect(toDraft({ ...stateFromEvent(TIMED), reminders: [] }).reminders).toEqual([])
  })

  it('an all-day event never sends minutes, and a timed one never sends the all-day switch', () => {
    const allDay = toDraft({ ...stateFromEvent(ALL_DAY), reminders: [30], allDayReminder: false })
    expect(allDay).not.toHaveProperty('reminders')
    expect(allDay.allDayReminder).toBe(false)
    expect(toDraft({ ...stateFromEvent(TIMED), reminders: [30], allDayReminder: false })).not.toHaveProperty('allDayReminder')
  })

  it('a change to an event leaves the reminders out when they were not touched', () => {
    const initial = stateFromEvent({ ...TIMED, reminders: [{ minutesBefore: 15 }] })
    const draft = toUpdateDraft(initial, { ...initial, title: 'Dentist again' })
    expect(draft).not.toHaveProperty('reminders')
    expect(draft).not.toHaveProperty('allDayReminder')
  })

  it('a change sends the new list, and null takes the event back to everybody their own', () => {
    const initial = stateFromEvent({ ...TIMED, reminders: [{ minutesBefore: 15 }] })
    expect(toUpdateDraft(initial, { ...initial, reminders: [15, 5] }).reminders).toEqual([{ minutesBefore: 15 }, { minutesBefore: 5 }])
    expect(toUpdateDraft(initial, { ...initial, reminders: null }).reminders).toBeNull()
  })

  it('the all-day switch is sent only when it moved', () => {
    const initial = stateFromEvent(ALL_DAY)
    expect(toUpdateDraft(initial, initial)).not.toHaveProperty('allDayReminder')
    expect(toUpdateDraft(initial, { ...initial, allDayReminder: false }).allDayReminder).toBe(false)
    const off = stateFromEvent({ ...ALL_DAY, allDayReminder: false })
    expect(toUpdateDraft(off, { ...off, allDayReminder: null }).allDayReminder).toBeNull()
  })

  it('a timed event made all-day drops its list on the hub', () => {
    const initial = stateFromEvent({ ...TIMED, reminders: [{ minutesBefore: 15 }] })
    expect(toUpdateDraft(initial, { ...initial, allDay: true }).reminders).toBeNull()
  })

  it('a touched reminder makes the form dirty', () => {
    const initial: EventFormState = newEventState(START, START, 'family')
    expect(isFormDirty(initial, { ...initial })).toBe(false)
    expect(isFormDirty(initial, { ...initial, reminders: [] })).toBe(true)
    expect(isFormDirty(initial, { ...initial, allDayReminder: false })).toBe(true)
  })

  it('my own reminders for a calendar are none when I do not follow it or switched it off', () => {
    expect(personalReminders(undefined)).toEqual([])
    expect(personalReminders({ enabled: false, reminders: [{ minutesBefore: 5 }] })).toEqual([])
    expect(personalReminders({ enabled: true, reminders: [{ minutesBefore: 5 }] })).toEqual([5])
  })
})

interface FormOptions {
  readonly event?: CalendarEvent
  readonly followed?: MyCalendarNotifications['followed']
  readonly pause?: 'off' | 'muted'
  readonly onSave?: (state: EventFormState) => void
}
function form({ event = TIMED, followed, pause, onSave = noop }: FormOptions): ReturnType<typeof render> {
  return render(createElement(EventFormSheet, { visible: true, initial: stateFromEvent(event), editing: true, calendars: CALENDARS, followed, reminderPause: pause ?? null, locale: 'en', saving: false, deleting: false, error: null, onSave, onClose: noop }))
}

describe('the reminders in the event form', () => {
  it('are not drawn while my notifications are not known', () => {
    const view = form({})
    expect(view.queryByText('Reminders')).toBeNull()
    expect(view.queryByTestId('calendar-form-reminder-add')).toBeNull()
  })

  it('show my own reminder for the calendar when the event has none of its own', () => {
    const view = form({ followed: FOLLOWED })
    expect(view.queryByTestId('calendar-form-reminder-60')).not.toBeNull()
    expect(view.getByTestId('calendar-form-reminder-note').textContent).toContain('Your reminder for Family.')
    expect(view.queryByTestId('calendar-form-reminder-reset')).toBeNull()
  })

  it('with my reminders off or muted, say so and promise none', () => {
    const note = (view: ReturnType<typeof form>): string | null => view.getByTestId('calendar-form-reminder-note').textContent
    const off = form({ followed: FOLLOWED, pause: 'off' })
    expect(note(off)).toContain('Your event reminders are off.')
    expect(note(off)).not.toContain('Your reminder for')
    cleanup()
    const muted = form({ followed: FOLLOWED, pause: 'muted' })
    expect(note(muted)).toContain('Your reminders are muted.')
    expect(note(muted)).not.toContain('Your reminder for')
    cleanup()
    expect(note(form({ event: ALL_DAY, followed: FOLLOWED, pause: 'off' }))).toContain('Your event reminders are off.')
  })

  it('say so when I do not follow the calendar, instead of an unexplained empty list', () => {
    const view = form({ event: { ...TIMED, calendarId: 'waste' }, followed: FOLLOWED })
    expect(view.getByTestId('calendar-form-reminder-note').textContent).toContain('You do not follow Waste')
  })

  it('removing one makes the list the event own, saved with the event', () => {
    const saved: EventFormState[] = []
    const view = form({ followed: FOLLOWED, onSave: (state) => saved.push(state) })
    fireEvent.click(view.getByTestId('calendar-form-reminder-remove-60'))
    expect(view.getByTestId('calendar-form-reminder-note').textContent).toContain('This event has its own reminders')
    fireEvent.click(view.getByTestId('calendar-form-save'))
    expect(saved.map((state) => state.reminders)).toEqual([[]])
  })

  it('an event with its own list shows it, and the reset row gives everybody their own back', () => {
    const saved: EventFormState[] = []
    const view = form({ event: { ...TIMED, reminders: [{ minutesBefore: 15 }] }, followed: FOLLOWED, onSave: (state) => saved.push(state) })
    expect(view.queryByTestId('calendar-form-reminder-15')).not.toBeNull()
    expect(view.queryByTestId('calendar-form-reminder-60')).toBeNull()
    fireEvent.click(view.getByTestId('calendar-form-reminder-reset'))
    expect(view.queryByTestId('calendar-form-reminder-60')).not.toBeNull()
    fireEvent.click(view.getByTestId('calendar-form-save'))
    expect(saved.map((state) => state.reminders)).toEqual([null])
  })

  it('an all-day event has one switch, on unless the event says nobody', () => {
    const saved: EventFormState[] = []
    const view = form({ event: ALL_DAY, followed: FOLLOWED, onSave: (state) => saved.push(state) })
    expect(view.queryByTestId('calendar-form-reminder-add')).toBeNull()
    const toggle = view.getByTestId('calendar-form-allday-reminder')
    expect(toggle.getAttribute('aria-checked')).toBe('true')
    fireEvent.click(toggle)
    expect(view.getByTestId('calendar-form-allday-reminder').getAttribute('aria-checked')).toBe('false')
    fireEvent.click(view.getByTestId('calendar-form-save'))
    expect(saved.map((state) => state.allDayReminder)).toEqual([false])
  })
})

describe('the Notifications row above the calendars', () => {
  const entry = (): ReturnType<typeof render> => render(createElement(CalendarNotifyProvider, null, createElement(NotifyEntryRow, { onPress: () => host.navigated.push('Notifications') })))

  it('is drawn on a hub that has calendar notifications, and opens the page', async () => {
    host.hub['calendarNotifications.getMine'] = { settings: { remindersEnabled: true, followed: {}, allDayTime: { daysBefore: 0, minuteOfDay: 480 }, mute: null, destinationIds: [] }, destinationOptions: [], suggestedReminders: [] }
    const view = entry()
    fireEvent.click(await view.findByTestId('calendar-notify-entry'))
    expect(host.navigated).toEqual(['Notifications'])
  })

  it('is not drawn on a hub without them', async () => {
    const view = entry()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(view.queryByTestId('calendar-notify-entry')).toBeNull()
  })

  it('is not drawn on an older hub, which refuses the read as an unknown procedure', async () => {
    const read = vi.fn(() => {
      throw new HubError('NOT_FOUND', 'any words')
    })
    host.hub['calendarNotifications.getMine'] = read
    const view = entry()
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(read).toHaveBeenCalled()
    expect(view.queryByTestId('calendar-notify-entry')).toBeNull()
  })

  it('stays, so the page can say what failed, when reading them failed', async () => {
    host.hub['calendarNotifications.getMine'] = () => {
      throw new Error('offline')
    }
    const view = entry()
    await view.findByTestId('calendar-notify-entry')
  })
})
