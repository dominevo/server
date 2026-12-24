/**
 * Move one event to another calendar (planning#1501). Every refusal comes BEFORE anything is
 * written; once a write has been sent, a timeout or a thrown failure is an UNKNOWN outcome and is
 * reported as such (`outcomeUnknown`), never guessed and never followed by a call that could
 * duplicate or delete.
 *
 * 1. The two calendars resolve like a plain delete (source) and create (target).
 * 2. `getEvent` reads the event with the extras it carries; its `seriesId` says it is recurring.
 * 3. Two calendars of ONE source that has a move of its own: that move, then the field changes
 *    (the move is the call that can be refused and must leave nothing changed).
 * 4. Otherwise a copy: `createEvent` in the target, and only after a clean answer `deleteEvent` in
 *    the source. A series never copies; what the copy would lose is asked first (`would-lose`).
 *
 * Logs carry ids only, never a title.
 */
import type {
  CalendarEvent,
  CalendarEventDraft,
  CalendarMoveFollowUp,
  CalendarMoveLoss,
  CalendarMoveRefusalReason,
  CalendarMoveResult,
  CalendarWriteRefusalReason,
  ICalendarsEditProvider,
} from '@dominevo/types'
import {
  type CalendarsWriterDeps,
  type Owner,
  SourceTimeout,
  type WriteAccess,
  calendarLogRef,
  detailForLog,
  isOwner,
  messageOf,
  notYours,
  stampEvent,
  unstamp,
  withTimeout,
} from './calendars-write-access.js'

const LABEL = 'move'

function draftOf(event: CalendarEvent): CalendarEventDraft {
  return {
    title: event.title,
    startMs: event.startMs,
    endMs: event.endMs,
    ...(event.allDay !== undefined ? { allDay: event.allDay } : {}),
    ...(event.description !== undefined ? { description: event.description } : {}),
    ...(event.location !== undefined ? { location: event.location } : {}),
    // A copy keeps the event's own reminders when the target can store them (planning#1452).
    ...(event.reminders !== undefined ? { reminders: event.reminders } : {}),
  }
}

function refusal(reason: CalendarMoveRefusalReason, detail?: string): CalendarMoveResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail }
}

export function createCalendarsMover(
  deps: CalendarsWriterDeps,
  access: WriteAccess,
): ICalendarsEditProvider['moveEvent'] {
  const { refused, resolve, failure, where } = access

  /** A refusal the source ANSWERED: logged once, no unknown outcome. */
  function answered(
    calendarId: string,
    reason: CalendarMoveRefusalReason,
    detail?: string,
  ): CalendarMoveResult {
    deps.logger.info('calendar write refused by the source', {
      meta: { op: LABEL, ...where(calendarId), reason },
    })
    return refusal(reason, detail)
  }

  /** A refusal of the move itself (not of one write), logged like every other. */
  function refusedMove(
    calendarId: string,
    reason: CalendarMoveRefusalReason,
    detail: string,
  ): CalendarMoveResult {
    deps.logger.info('calendar write refused', {
      meta: {
        op: LABEL,
        ...where(calendarId),
        reason,
        detail: detailForLog(detail, calendarId, where(calendarId).sourceId),
      },
    })
    return refusal(reason, detail)
  }

  /** A write was sent and did not answer cleanly: the outcome is unknown. */
  function unknown(sourceId: string, calendarId: string, err: unknown): CalendarMoveResult {
    deps.logger.warn('calendar move: the outcome of a write is unknown', {
      meta: {
        op: LABEL,
        sourceId,
        calendar: calendarLogRef(calendarId),
        error: detailForLog(messageOf(err), calendarId, sourceId),
      },
    })
    return {
      ok: false,
      reason: err instanceof SourceTimeout ? 'source-unavailable' : 'source-failed',
      detail: `${messageOf(err)} (the outcome is unknown)`,
      outcomeUnknown: true,
    }
  }

  function followUp(
    sourceId: string,
    calendarId: string,
    what: string,
    reason: CalendarWriteRefusalReason,
    detail: string | undefined,
    outcomeUnknown: boolean,
  ): CalendarMoveFollowUp {
    deps.logger.warn(`calendar move: ${what}`, {
      meta: { sourceId, calendar: calendarLogRef(calendarId), reason, outcomeUnknown },
    })
    return {
      reason,
      ...(detail !== undefined ? { detail } : {}),
      ...(outcomeUnknown ? { outcomeUnknown: true as const } : {}),
    }
  }

  function followUpOfError(
    sourceId: string,
    calendarId: string,
    what: string,
    err: unknown,
  ): CalendarMoveFollowUp {
    return followUp(
      sourceId,
      calendarId,
      what,
      err instanceof SourceTimeout ? 'source-unavailable' : 'source-failed',
      messageOf(err),
      true,
    )
  }

  /** The source's own move, then the field changes. `null`: it has none for this pair. */
  async function ownMove(
    src: Owner,
    dst: Owner,
    localEventId: string,
    moveId: string,
    changes: CalendarEventDraft | undefined,
    targetCalendarId: string,
    known: CalendarEvent,
  ): Promise<CalendarMoveResult | null> {
    const move = src.source.provider.moveEvent
    if (src.source.id !== dst.source.id || move === undefined) return null
    const sourceId = src.source.id
    let moved
    try {
      moved = await withTimeout(
        move({
          calendarId: src.localCalendarId,
          eventId: moveId,
          targetCalendarId: dst.localCalendarId,
        }),
        deps.timeoutMs,
      )
    } catch (err: unknown) {
      return unknown(sourceId, targetCalendarId, err)
    }
    if (!moved.ok) {
      return moved.reason === 'unsupported'
        ? null
        : answered(targetCalendarId, moved.reason, moved.detail)
    }
    // The event is filled whenever the new id is known: an own move keeps the id, so the answer
    // that carries none is the event as read, now in the target.
    const event = stampEvent(sourceId, moved.event ?? { ...known, calendarId: dst.localCalendarId })
    if (changes === undefined) return { ok: true, event }
    const update = src.source.provider.updateEvent
    const newId = moved.event?.id ?? localEventId
    let changesNotSaved: CalendarMoveFollowUp | undefined
    let latest = event
    if (update === undefined) {
      changesNotSaved = followUp(
        sourceId,
        targetCalendarId,
        'the changes after a move were not saved',
        'unsupported',
        `source '${sourceId}' implements no 'update'`,
        false,
      )
    } else {
      try {
        const updated = await withTimeout(
          update({ calendarId: dst.localCalendarId, eventId: newId, event: changes }),
          deps.timeoutMs,
        )
        if (!updated.ok) {
          changesNotSaved = followUp(
            sourceId,
            targetCalendarId,
            'the changes after a move were not saved',
            updated.reason,
            updated.detail,
            false,
          )
        } else if (updated.event !== undefined) {
          latest = stampEvent(sourceId, updated.event)
        }
      } catch (err: unknown) {
        changesNotSaved = followUpOfError(
          sourceId,
          targetCalendarId,
          'the changes after a move were not saved',
          err,
        )
      }
    }
    return {
      ok: true,
      event: latest,
      ...(changesNotSaved !== undefined ? { changesNotSaved } : {}),
    }
  }

  /** Copy into the target; delete in the source only after a clean answer. */
  async function copy(
    src: Owner,
    dst: Owner,
    localEventId: string,
    draft: CalendarEventDraft,
    calendarId: string,
    targetCalendarId: string,
  ): Promise<CalendarMoveResult> {
    const create = dst.source.provider.createEvent
    if (create === undefined) {
      return refused(
        LABEL,
        targetCalendarId,
        'unsupported',
        `source '${dst.source.id}' implements no 'create'`,
      )
    }
    let created
    try {
      created = await withTimeout(
        create({ calendarId: dst.localCalendarId, event: draft }),
        deps.timeoutMs,
      )
    } catch (err: unknown) {
      return unknown(dst.source.id, targetCalendarId, err)
    }
    if (!created.ok) return answered(targetCalendarId, created.reason, created.detail)
    const event = created.event === undefined ? undefined : stampEvent(dst.source.id, created.event)
    const remove = src.source.provider.deleteEvent
    let leftInSource: CalendarMoveFollowUp | undefined
    const left = (): string => 'created in the target but not deleted in the source'
    if (remove === undefined) {
      leftInSource = followUp(
        src.source.id,
        calendarId,
        left(),
        'unsupported',
        `source '${src.source.id}' implements no 'delete'`,
        false,
      )
    } else {
      try {
        const deleted = await withTimeout(
          remove({ calendarId: src.localCalendarId, eventId: localEventId }),
          deps.timeoutMs,
        )
        if (!deleted.ok && deleted.reason !== 'not-found') {
          leftInSource = followUp(
            src.source.id,
            calendarId,
            left(),
            deleted.reason,
            deleted.detail,
            false,
          )
        }
      } catch (err: unknown) {
        leftInSource = followUpOfError(src.source.id, calendarId, left(), err)
      }
    }
    return {
      ok: true,
      ...(event !== undefined ? { event } : {}),
      ...(leftInSource !== undefined ? { leftInSource } : {}),
    }
  }

  return async (input) => {
    if (input.calendarId === input.targetCalendarId) {
      return refused(LABEL, input.calendarId, 'invalid', 'the event is already in that calendar')
    }
    if (input.event !== undefined && !(input.event.endMs > input.event.startMs)) {
      return refused(LABEL, input.calendarId, 'invalid', 'the event must end after it starts')
    }
    const src = await resolve('delete', input.calendarId, LABEL)
    if (!isOwner(src)) return src
    const dst = await resolve('create', input.targetCalendarId, LABEL)
    if (!isOwner(dst)) return dst
    const localEventId = unstamp(src.source.id, input.eventId)
    if (localEventId === null) {
      return refused(LABEL, input.calendarId, 'not-found', notYours(input.eventId, src.source.id))
    }
    const getEvent = src.source.provider.getEvent
    if (getEvent === undefined) {
      return refused(
        LABEL,
        input.calendarId,
        'unsupported',
        `source '${src.source.id}' cannot read one event back`,
      )
    }
    let got
    try {
      got = await withTimeout(
        getEvent({ calendarId: src.localCalendarId, eventId: localEventId }),
        deps.timeoutMs,
      )
    } catch (err: unknown) {
      return failure(LABEL, src.source.id, input.calendarId, err)
    }
    if (!got.ok) return answered(input.calendarId, got.reason, got.detail)

    const seriesId = got.event.seriesId
    if (seriesId !== undefined) {
      if (input.scope !== 'series') {
        return refusedMove(
          input.calendarId,
          'recurring',
          'the event belongs to a series; one occurrence alone never moves',
        )
      }
      if (input.event !== undefined) {
        return refused(
          LABEL,
          input.calendarId,
          'invalid',
          'the times of one occurrence are not the times of the series',
        )
      }
    }

    const own = await ownMove(
      src,
      dst,
      localEventId,
      seriesId ?? localEventId,
      input.event,
      input.targetCalendarId,
      got.event,
    )
    if (own !== null) return own

    if (seriesId !== undefined) {
      return refusedMove(
        input.calendarId,
        'series-not-movable',
        'a series moves only inside one account; it cannot be copied',
      )
    }
    const accepted: readonly CalendarMoveLoss[] = input.accept ?? []
    const losses = got.carries.filter((loss) => !accepted.includes(loss))
    if (losses.length > 0) {
      deps.logger.info('calendar write refused', {
        meta: { op: LABEL, ...where(input.calendarId), reason: 'would-lose', losses },
      })
      return {
        ok: false,
        reason: 'would-lose',
        detail: `the target cannot keep: ${losses.join(', ')}`,
        losses,
      }
    }
    return copy(
      src,
      dst,
      localEventId,
      input.event ?? draftOf(got.event),
      input.calendarId,
      input.targetCalendarId,
    )
  }
}
