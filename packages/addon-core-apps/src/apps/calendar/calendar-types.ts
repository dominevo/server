/**
 * calendar-types — the shapes the Calendar app reads and writes, taken from the hub's own cap definitions
 * (`calendars-read`, `calendars-edit`) so a field the hub renames fails to compile here. Types only: nothing of
 * `@dominevo/types` reaches the bundle.
 */
import type {
  CalendarEntry,
  CalendarEvent,
  CalendarEventDraft,
  CalendarMoveEventInput,
  CalendarMoveLoss,
  CalendarMoveRefusalReason,
  CalendarMoveResult,
  CalendarWriteRefusalReason,
  CalendarWriteResult,
} from '@dominevo/types'

export type { CalendarEntry, CalendarEvent, CalendarEventDraft, CalendarMoveEventInput, CalendarMoveLoss, CalendarMoveRefusalReason, CalendarMoveResult, CalendarWriteResult }
/** Why a write was refused. */
export type CalendarWriteRefusal = CalendarWriteRefusalReason

/** The four ways the app shows time. */
export type CalendarView = 'month' | 'week' | 'agenda' | 'day'
export const CALENDAR_VIEWS: readonly CalendarView[] = ['month', 'week', 'agenda', 'day']
