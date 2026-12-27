/** calendar-read-only — why an event cannot be changed, or `null` when it can. */
import type { ReadOnlyReason } from './EventDetailSheet.js'
import type { AnswerState } from './calendar-answers.js'
import type { CalendarEntry } from './calendar-types.js'

export function readOnlyReasonOf(
  answers: AnswerState,
  canEditFeature: boolean,
  calendar: CalendarEntry | undefined,
  mayUpdate: boolean,
): ReadOnlyReason | null {
  if (mayUpdate) return null
  if (answers !== 'answered') return 'cannot-check'
  if (!canEditFeature) return 'permission'
  if (calendar === undefined) return 'not-listed'
  return calendar.writesBlocked?.reason === 'reconnect-required'
    ? 'reconnect-required'
    : 'source-read-only'
}
