// @vitest-environment jsdom
/** The edit form's two buttons that write: neither may start while the other is in flight. */
import { cleanup, render } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stateFromEvent } from '../calendar-form-model.js'
import type { CalendarEntry, CalendarEvent } from '../calendar-types.js'
import { EventFormSheet } from '../EventFormSheet.js'
import { resetHost } from './host-stubs/fake-host.js'

vi.mock('react-native', async () => (await import('./host-stubs/fake-host.js')).reactNative)
vi.mock('react-native-safe-area-context', async () => (await import('./host-stubs/fake-host.js')).safeArea)
vi.mock('@dominevo/viewer-kit', async () => (await import('./host-stubs/fake-host.js')).kit)

const EVENT: CalendarEvent = { id: 'e1', calendarId: 'hub:family', title: 'Meeting', startMs: Date.now(), endMs: Date.now() + 3_600_000 }
const FAMILY: CalendarEntry = { id: 'hub:family', name: 'Family', source: 'addon', enabled: true, writes: ['create', 'update', 'delete'], color: '#336699', defaultColor: '#000000', visible: true }
const noop = (): void => undefined

function form(inFlight: { readonly saving: boolean; readonly deleting: boolean }): ReturnType<typeof render> {
  return render(createElement(EventFormSheet, { visible: true, initial: stateFromEvent(EVENT), editing: true, calendars: [FAMILY], locale: 'en', error: null, onDelete: noop, onSave: noop, onClose: noop, ...inFlight }))
}
const disabled = (el: HTMLElement): boolean => el.closest('[aria-disabled="true"]') !== null

beforeEach(resetHost)
afterEach(cleanup)

describe('EventFormSheet write buttons', () => {
  it('both are live while nothing is in flight', () => {
    const view = form({ saving: false, deleting: false })
    expect(disabled(view.getByTestId('calendar-form-delete'))).toBe(false)
    expect(disabled(view.getByTestId('calendar-form-save'))).toBe(false)
  })
  it('Delete is off while a save is in flight', () => {
    expect(disabled(form({ saving: true, deleting: false }).getByTestId('calendar-form-delete'))).toBe(true)
  })
  it('Save is off while a delete is in flight', () => {
    expect(disabled(form({ saving: false, deleting: true }).getByTestId('calendar-form-save'))).toBe(true)
  })
})
