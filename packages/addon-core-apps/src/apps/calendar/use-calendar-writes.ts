/**
 * use-calendar-writes — save and delete of an event, each answered to the sheet it started from (`instance` /
 * `isCurrent`), never to whatever is open when the answer arrives. A typed refusal is printed under the open sheet;
 * a transport failure says the hub did not answer. A save or delete closes the sheet only when the hub accepted. A save
 * that changes the calendar of an existing event is a move (`use-calendar-move`), which also closes the form when the
 * outcome is unknown, so a second Save cannot copy the event again.
 */
import { useConfirm } from '@dominevo/viewer-kit'
import { isMoving } from './calendar-move-model.js'
import { toDraft, toUpdateDraft, type EventFormState } from './calendar-form-model.js'
import { REFUSAL_KEYS } from './calendar-messages.js'
import { SHEET_CLOSED, type CalendarSheet } from './calendar-sheet-state.js'
import type { CalendarEvent, CalendarWriteResult } from './calendar-types.js'
import { useCalendarMove } from './use-calendar-move.js'
import type { EventWriters } from './use-calendar-data.js'
import type { SheetRequests } from './use-sheet-requests.js'
import type { CalendarText } from './use-calendar-text.js'

export interface CalendarWrites {
  readonly save: (state: EventFormState) => Promise<void>
  readonly remove: (event: CalendarEvent) => Promise<void>
}

export function useCalendarWrites(sheet: CalendarSheet, sheets: SheetRequests, writers: EventWriters, t: CalendarText): CalendarWrites {
  const confirm = useConfirm()
  const { instance, isCurrent, setSheetError, show, track } = sheets
  const move = useCalendarMove(sheets, writers, t)

  const settle = (started: number, write: Promise<CalendarWriteResult>): Promise<void> =>
    track(write).then(
      (result) => {
        // The sheet the write started from may be gone, or another one (even another New form) open by now.
        if (!isCurrent(started)) return
        if (result.ok) show(SHEET_CLOSED)
        else setSheetError(t(REFUSAL_KEYS[result.reason]))
      },
      () => {
        if (isCurrent(started)) setSheetError(t('v2.calendarApp.refusal.failed'))
      },
    )

  const save = async (state: EventFormState): Promise<void> => {
    if (state.calendarId === null || sheet.kind !== 'form') return
    const editing = sheet.editing
    if (editing !== null && isMoving(sheet.initial, state))
      return move(editing, sheet.initial, state)
    const started = instance()
    setSheetError(null)
    await settle(
      started,
      editing !== null
        ? writers.update({ calendarId: editing.calendarId, eventId: editing.id, event: toUpdateDraft(sheet.initial, state) })
        : writers.create({ calendarId: state.calendarId, event: toDraft(state) }),
    )
  }

  const remove = async (event: CalendarEvent): Promise<void> => {
    const accepted = await confirm({
      title: t('v2.calendarApp.deleteConfirm.title'),
      message: t('v2.calendarApp.deleteConfirm.body', { title: event.title }),
      confirmLabel: t('v2.common.delete'),
      destructive: true,
    })
    if (!accepted) return
    const started = instance()
    setSheetError(null)
    await settle(started, writers.remove({ calendarId: event.calendarId, eventId: event.id }))
  }

  return { save, remove }
}
