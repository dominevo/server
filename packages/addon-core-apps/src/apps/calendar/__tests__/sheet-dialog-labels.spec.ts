// @vitest-environment jsdom
/**
 * Every sheet the Calendar opens names its dialog (`dialogLabel`): a screen reader announces a sheet by it. A spec per
 * mounted sheet, and a scan so a sixth sheet cannot be added without one.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { cleanup, fireEvent, render } from '@testing-library/react'
import { createElement, type ReactNode } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { CalendarPrefsProvider } from '../calendar-prefs-context.js'
import { newEventState } from '../calendar-form-model.js'
import type { CalendarEntry, CalendarEvent } from '../calendar-types.js'
import { CalendarsList } from '../CalendarsList.js'
import { DateTimeSheet } from '../DateTimeSheet.js'
import { DayEventsSheet } from '../DayEventsSheet.js'
import { EventDetailSheet } from '../EventDetailSheet.js'
import { AllDayTimeSheet } from '../AllDayTimeSheet.js'
import { EventFormSheet } from '../EventFormSheet.js'
import { resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock(
  'react-native-safe-area-context',
  async () => (await import('./host-stubs/fake-host.js')).safeArea,
)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const DAY = new Date(2026, 5, 10).getTime()
const EVENT: CalendarEvent = {
  id: 'e1',
  calendarId: 'family',
  title: 'Dentist',
  startMs: DAY + 9 * 3_600_000,
  endMs: DAY + 10 * 3_600_000,
}
const FAMILY: CalendarEntry = {
  id: 'family',
  name: 'Family',
  source: 'addon',
  enabled: true,
  writes: ['create', 'update', 'delete'],
  color: '#336699',
  defaultColor: '#336699',
  visible: true,
}
const noop = (): void => undefined

const labelOf = (view: ReturnType<typeof render>): string | null =>
  view.getByRole('dialog').getAttribute('aria-label')
const withPrefs = (child: ReactNode): ReactNode => createElement(CalendarPrefsProvider, null, child)

beforeEach(resetHost)
afterEach(cleanup)

describe('dialogLabel on every sheet', () => {
  it('the event detail is named by its event', () => {
    const view = render(
      createElement(EventDetailSheet, {
        event: EVENT,
        calendar: FAMILY,
        color: '#336699',
        locale: 'en',
        canDelete: false,
        readOnlyReason: null,
        onDelete: noop,
        onClose: noop,
      }),
    )
    expect(labelOf(view)).toBe('Dentist')
  })

  it('the event form is named by what it does', () => {
    const open = (editing: boolean): string | null =>
      labelOf(
        render(
          createElement(EventFormSheet, {
            visible: true,
            initial: newEventState(DAY, DAY, 'family'),
            editing,
            calendars: [FAMILY],
            locale: 'en',
            saving: false,
            deleting: false,
            error: null,
            onSave: noop,
            onClose: noop,
          }),
        ),
      )
    expect(open(false)).toBe('New event')
    cleanup()
    expect(open(true)).toBe('Edit event')
  })

  it('the day list is named by its day', () => {
    const view = render(
      createElement(DayEventsSheet, {
        dayMs: DAY,
        events: [EVENT],
        blocked: false,
        locale: 'en',
        colorOf: () => '#336699',
        onOpenEvent: noop,
        weather: { days: new Map(), credit: null, old: null },
        onOpenWeather: noop,
        onClose: noop,
      }),
    )
    expect(labelOf(view)).toBe('Wednesday, June 10')
  })

  it('the date and time picker is named by the field it sets', () => {
    const view = render(
      createElement(DateTimeSheet, {
        visible: true,
        title: 'Starts',
        valueMs: DAY,
        withTime: true,
        locale: 'en',
        onConfirm: noop,
        onClose: noop,
      }),
    )
    expect(labelOf(view)).toBe('Starts')
  })

  it('the colour sheet is named "Colour"', () => {
    const view = render(withPrefs(createElement(CalendarsList, { calendars: [FAMILY] })))
    expect(view.queryByRole('dialog')).toBeNull()
    fireEvent.click(view.getByTestId('calendar-colour-family'))
    expect(labelOf(view)).toBe('Colour')
  })

  it('the all-day reminder time sheet is named by the setting it changes', () => {
    const view = render(
      createElement(AllDayTimeSheet, {
        visible: true,
        value: { daysBefore: 1, minuteOfDay: 1140 },
        onConfirm: noop,
        onClose: noop,
      }),
    )
    expect(labelOf(view)).toBe('All-day events')
  })

  it('no sheet in the source is without a dialogLabel', () => {
    // An opening tag ends at the end of a line; an arrow function inside it does not.
    const dir = join(__dirname, '..')
    const sheets = readdirSync(dir)
      .filter((file) => file.endsWith('.tsx'))
      .flatMap((file) =>
        [...readFileSync(join(dir, file), 'utf8').matchAll(/<SheetModal\b[\s\S]*?>\n/g)].map(
          (match) => ({ file, tag: match[0] }),
        ),
      )
    expect(sheets.length).toBe(9)
    expect(
      sheets.filter(({ tag }) => !tag.includes('dialogLabel=')).map(({ file }) => file),
    ).toEqual([])
  })
})
