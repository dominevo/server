/**
 * use-calendar-move — Save of an edit that changes the event's calendar (planning#1501). The hub refuses before it writes
 * when the target cannot keep something, so the person is asked once per new loss (`negotiateMove`) and the form stays
 * open on a refusal. A move that may or may not have happened (the hub's typed `outcomeUnknown`, or a call that failed
 * without a typed answer) is never retried: the ranges are read again, the form closes so a second Save cannot copy the
 * event again, and a notice says to check both calendars. A move that landed with a leftover step closes the form and
 * says so in a notice. One move at a time: a second tap while one is in flight does nothing.
 */
import { logger, useConfirm, useNotice } from '@dominevo/viewer-kit'
import { useRef } from 'react'
import { isSeries, moveConflictKey, moveInput, negotiateMove, type MoveEnd } from './calendar-move-model.js'
import type { EventFormState } from './calendar-form-model.js'
import { lossKey, moveRefusalKey } from './calendar-messages.js'
import { SHEET_CLOSED } from './calendar-sheet-state.js'
import type { CalendarEvent } from './calendar-types.js'
import type { EventWriters } from './use-calendar-data.js'
import type { SheetRequests } from './use-sheet-requests.js'
import type { CalendarText } from './use-calendar-text.js'

export type CalendarMove = (editing: CalendarEvent, initial: EventFormState, state: EventFormState) => Promise<void>

export function useCalendarMove(sheets: SheetRequests, writers: EventWriters, t: CalendarText): CalendarMove {
  const confirm = useConfirm()
  const notify = useNotice()
  const busy = useRef(false)
  const { instance, isCurrent, setSheetError, show, track, afterDismiss } = sheets

  const askLosses = (losses: readonly string[]): Promise<boolean> =>
    confirm({
      title: t('v2.calendarApp.move.confirmTitle'),
      // Unknown losses all read the same generic phrase: it is said once.
      message: t('v2.calendarApp.move.confirmBody', { losses: [...new Set(losses.map((loss) => t(lossKey(loss))))].join(', ') }),
      confirmLabel: t('v2.calendarApp.move.confirmAction'),
    })

  /** Close the form (if it is still the one the move came from) and say `messageKey` once the dismissal is over. */
  const closeWithNotice = async (messageKey: string, started: number): Promise<void> => {
    if (isCurrent(started)) show(SHEET_CLOSED)
    await afterDismiss()
    notify({ title: t('v2.calendarApp.move.noticeTitle'), message: t(messageKey) })
  }

  const finish = async (end: MoveEnd, started: number): Promise<void> => {
    switch (end.kind) {
      case 'declined':
      case 'abandoned':
        return
      case 'gave-up':
        if (isCurrent(started)) setSheetError(t(moveRefusalKey('unknown')))
        return
      case 'refused':
        if (end.result.outcomeUnknown === true) return closeWithNotice('v2.calendarApp.move.outcomeUnknown', started)
        if (isCurrent(started)) setSheetError(t(moveRefusalKey(end.result.reason)))
        return
      case 'done': {
        const { leftInSource, changesNotSaved } = end.result
        if (isCurrent(started)) show(SHEET_CLOSED)
        if (leftInSource === undefined && changesNotSaved === undefined) return
        if (leftInSource !== undefined) return closeWithNotice('v2.calendarApp.move.leftInSource', started)
        const unknown = changesNotSaved?.outcomeUnknown === true
        return closeWithNotice(unknown ? 'v2.calendarApp.move.changesMayNotBeSaved' : 'v2.calendarApp.move.changesNotSaved', started)
      }
    }
  }

  return async (editing, initial, state) => {
    if (busy.current) return
    const conflict = moveConflictKey(isSeries(editing), initial, state)
    if (conflict !== null) {
      setSheetError(t(conflict))
      return
    }
    busy.current = true
    const started = instance()
    setSheetError(null)
    try {
      const end = await track(
        negotiateMove({
          send: (accept) => {
            const input = moveInput(editing, initial, state, accept)
            if (input === null) throw new Error('calendar: a move needs a target calendar')
            return writers.move(input)
          },
          ask: askLosses,
          current: () => isCurrent(started),
        }),
      )
      await finish(end, started)
    } catch (error) {
      logger.warn('calendar', 'move call failed without a typed answer', { error: String(error) })
      // The host puts a plain Error on a rejected call: a refused call, bad input, being offline and a lost answer look the
      // same, so nothing says whether the hub ran it. Read the events again and have the person check both calendars.
      writers.reload()
      await closeWithNotice('v2.calendarApp.move.unconfirmed', started)
    } finally {
      busy.current = false
    }
  }
}
