/**
 * use-calendar-move — Save of an edit that changes the event's calendar (planning#1501). The hub refuses before it writes
 * when the target cannot keep something, so the person is asked once per new loss (`negotiateMove`) and the form stays
 * open on a refusal. A move whose outcome is unknown is never retried here: the person is told to reload. A move that
 * landed with a leftover step closes the form and says so in a notice.
 */
import { useConfirm, useNotice } from '@dominevo/viewer-kit'
import {
  moveInput,
  negotiateMove,
  seriesMoveWithEdits,
  isSeries,
  type MoveEnd,
} from './calendar-move-model.js'
import type { EventFormState } from './calendar-form-model.js'
import { lossKey, moveRefusalKey } from './calendar-messages.js'
import { SHEET_CLOSED } from './calendar-sheet-state.js'
import type { CalendarEvent, CalendarMoveLoss, CalendarMoveResult } from './calendar-types.js'
import type { EventWriters } from './use-calendar-data.js'
import type { SheetRequests } from './use-sheet-requests.js'
import type { CalendarText } from './use-calendar-text.js'

export type CalendarMove = (
  editing: CalendarEvent,
  initial: EventFormState,
  state: EventFormState,
) => Promise<void>

export function useCalendarMove(
  sheets: SheetRequests,
  writers: EventWriters,
  t: CalendarText,
): CalendarMove {
  const confirm = useConfirm()
  const notify = useNotice()
  const { instance, isCurrent, setSheetError, show, track, afterDismiss } = sheets

  const askLosses = (losses: readonly CalendarMoveLoss[]): Promise<boolean> =>
    confirm({
      title: t('v2.calendarApp.move.confirmTitle'),
      message: t('v2.calendarApp.move.confirmBody', {
        losses: losses.map((loss) => t(lossKey(loss))).join(', '),
      }),
      confirmLabel: t('v2.calendarApp.move.confirmAction'),
    })

  const finish = async (end: MoveEnd, started: number): Promise<void> => {
    if (end.kind === 'declined') return
    if (end.kind === 'refused') {
      if (!isCurrent(started)) return
      setSheetError(
        t(
          end.result.outcomeUnknown === true
            ? 'v2.calendarApp.move.outcomeUnknown'
            : moveRefusalKey(end.result.reason),
        ),
      )
      return
    }
    if (isCurrent(started)) show(SHEET_CLOSED)
    const { leftInSource, changesNotSaved } = end.result
    if (leftInSource === undefined && changesNotSaved === undefined) return
    await afterDismiss()
    notify({
      title: t('v2.calendarApp.move.noticeTitle'),
      message: t(
        leftInSource !== undefined
          ? 'v2.calendarApp.move.leftInSource'
          : 'v2.calendarApp.move.changesNotSaved',
      ),
    })
  }

  return async (editing, initial, state) => {
    if (seriesMoveWithEdits(isSeries(editing), initial, state)) {
      setSheetError(t('v2.calendarApp.move.seriesEdits'))
      return
    }
    const started = instance()
    setSheetError(null)
    const send = (accept: readonly CalendarMoveLoss[]): Promise<CalendarMoveResult> => {
      const input = moveInput(editing, initial, state, accept)
      if (input === null) throw new Error('calendar: a move needs a target calendar')
      return writers.move(input)
    }
    try {
      await finish(await track(negotiateMove(send, askLosses)), started)
    } catch {
      // The call left the app and no answer came back: it may have been done.
      if (isCurrent(started)) setSheetError(t('v2.calendarApp.move.outcomeUnknown'))
    }
  }
}
