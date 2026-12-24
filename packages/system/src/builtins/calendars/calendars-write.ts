/**
 * The write path of the `calendars` aggregator (planning#1393). A write names a stamped calendar
 * (`<providerAddonId>:<localId>`); it goes to that provider, which owns the data — the hub keeps no
 * shadow copy. Every expected refusal is returned as a typed {@link CalendarWriteResult}, so the
 * caller can say WHY (read-only, unknown, unsupported, …) and never has to parse an error string.
 */
import type {
  CalendarCreateEventInput,
  CalendarDeleteEventInput,
  CalendarUpdateEventInput,
  CalendarWriteOp,
  CalendarWriteResult,
  ICalendarsEditProvider,
} from '@dominevo/types'
import { createCalendarsMover } from './calendars-move.js'
import {
  type CalendarsWriterDeps,
  type Owner,
  createWriteAccess,
  isOwner,
  notYours,
  refuse,
  stampEvent,
  unstamp,
  withTimeout,
} from './calendars-write-access.js'

export type { CalendarWriterSource, CalendarsWriterDeps } from './calendars-write-access.js'

export function createCalendarsWriter(deps: CalendarsWriterDeps): ICalendarsEditProvider {
  const access = createWriteAccess(deps)
  const { refused, resolve, failure } = access

  function restamp(sourceId: string, result: CalendarWriteResult): CalendarWriteResult {
    if (!result.ok || result.event === undefined) return result
    return { ok: true, event: stampEvent(sourceId, result.event) }
  }

  async function run(
    op: CalendarWriteOp,
    calendarId: string,
    call: (owner: Owner) => Promise<CalendarWriteResult> | null,
  ): Promise<CalendarWriteResult> {
    const owner = await resolve(op, calendarId)
    if (!isOwner(owner)) return owner
    const pending = call(owner)
    if (pending === null) {
      return refused(
        op,
        calendarId,
        'unsupported',
        `source '${owner.source.id}' implements no '${op}'`,
      )
    }
    try {
      const result = restamp(owner.source.id, await withTimeout(pending, deps.timeoutMs))
      if (!result.ok) {
        deps.logger.info('calendar write refused by the source', {
          meta: { op, ...access.where(calendarId), reason: result.reason },
        })
      }
      return result
    } catch (err: unknown) {
      return failure(op, owner.source.id, calendarId, err)
    }
  }

  function badRange(draft: { readonly startMs: number; readonly endMs: number }): boolean {
    return !(draft.endMs > draft.startMs)
  }

  const notYoursResult = (eventId: string, sourceId: string): CalendarWriteResult =>
    refuse('not-found', notYours(eventId, sourceId))

  return {
    createEvent: async (input: CalendarCreateEventInput) => {
      if (badRange(input.event)) {
        return refused('create', input.calendarId, 'invalid', 'the event must end after it starts')
      }
      return run('create', input.calendarId, ({ source, localCalendarId }) =>
        source.provider.createEvent === undefined
          ? null
          : source.provider.createEvent({ calendarId: localCalendarId, event: input.event }),
      )
    },
    updateEvent: async (input: CalendarUpdateEventInput) => {
      if (badRange(input.event)) {
        return refused('update', input.calendarId, 'invalid', 'the event must end after it starts')
      }
      return run('update', input.calendarId, ({ source, localCalendarId }) => {
        const eventId = unstamp(source.id, input.eventId)
        if (eventId === null) return Promise.resolve(notYoursResult(input.eventId, source.id))
        if (source.provider.updateEvent === undefined) return null
        return source.provider.updateEvent({
          calendarId: localCalendarId,
          eventId,
          event: input.event,
        })
      })
    },
    deleteEvent: async (input: CalendarDeleteEventInput) =>
      run('delete', input.calendarId, ({ source, localCalendarId }) => {
        const eventId = unstamp(source.id, input.eventId)
        if (eventId === null) return Promise.resolve(notYoursResult(input.eventId, source.id))
        if (source.provider.deleteEvent === undefined) return null
        return source.provider.deleteEvent({ calendarId: localCalendarId, eventId })
      }),
    moveEvent: createCalendarsMover(deps, access),
  }
}
