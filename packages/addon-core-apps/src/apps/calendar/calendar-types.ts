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
type MoveRefused = Extract<CalendarMoveResult, { readonly ok: false }>

/**
 * The hub's answer to a move as this app reads it: a refusal reason or a loss a newer hub names and this build does not
 * know is still data to show and to send back, so both are plain strings here.
 */
export type MoveAnswer =
  | Extract<CalendarMoveResult, { readonly ok: true }>
  | (Omit<MoveRefused, 'reason' | 'losses'> & { readonly reason: string; readonly losses?: readonly string[] })

/** The move call as this app sends it: `accept` carries whatever the hub asked about and the person agreed to. */
export type MoveInput = Omit<CalendarMoveEventInput, 'accept'> & { readonly accept?: readonly string[] }

/** Why a write was refused. */
export type CalendarWriteRefusal = CalendarWriteRefusalReason

/** The four ways the app shows time. */
export type CalendarView = 'month' | 'week' | 'agenda' | 'day'
export const CALENDAR_VIEWS: readonly CalendarView[] = ['month', 'week', 'agenda', 'day']
