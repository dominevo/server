/**
 * calendar-sheet-state — which ONE top-level sheet the Calendar shows, pure. Two sibling native Modals open at once
 * leave an invisible one over the screen on iOS, so the screen holds a single state: nothing, a day's list, a day's
 * weather, an event's read-only detail, or the form (new or editing). A tap on an event goes straight to the form when
 * the session may update it.
 */
import { canWrite, stateFromEvent, type EventFormState } from './calendar-form-model.js'
import type { CalendarEntry, CalendarEvent } from './calendar-types.js'

export type CalendarSheet =
  | { readonly kind: 'closed' }
  | { readonly kind: 'day'; readonly dayMs: number }
  | { readonly kind: 'weather'; readonly date: string }
  | { readonly kind: 'detail'; readonly event: CalendarEvent }
  | {
      readonly kind: 'form'
      readonly initial: EventFormState
      readonly editing: CalendarEvent | null
    }

export const SHEET_CLOSED: CalendarSheet = { kind: 'closed' }

/** What a tap on an event opens: the edit form when the session may update it, else the read-only detail. */
export function sheetForEvent(
  event: CalendarEvent,
  calendar: CalendarEntry | undefined,
  canEditFeature: boolean,
): CalendarSheet {
  if (canEditFeature && canWrite(calendar, 'update'))
    return { kind: 'form', initial: stateFromEvent(event), editing: event }
  return { kind: 'detail', event }
}

export function sheetForDay(dayMs: number): CalendarSheet {
  return { kind: 'day', dayMs }
}

/** The hours of one date; a date and not a moment, as the weather has it. */
export function sheetForWeather(date: string): CalendarSheet {
  return { kind: 'weather', date }
}

export function sheetForNew(initial: EventFormState): CalendarSheet {
  return { kind: 'form', initial, editing: null }
}
