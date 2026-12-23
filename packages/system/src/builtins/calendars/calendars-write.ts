/**
 * The write path of the `calendars` aggregator (planning#1393). A write names a stamped calendar
 * (`<providerAddonId>:<localId>`); it goes to that provider, which owns the data — the hub keeps no
 * shadow copy. Every expected refusal is returned as a typed {@link CalendarWriteResult}, so the
 * caller can say WHY (read-only, unknown, unsupported, …) and never has to parse an error string.
 */
import type {
  CalendarCreateEventInput,
  CalendarDeleteEventInput,
  CalendarEvent,
  CalendarUpdateEventInput,
  CalendarWriteOp,
  CalendarWriteRefusalReason,
  CalendarWriteResult,
  ICalendarSourceProvider,
  ICalendarsEditProvider,
  IScopedLogger,
} from '@dominevo/types'

export interface CalendarWriterSource {
  readonly id: string
  readonly provider: ICalendarSourceProvider
}

export interface CalendarsWriterDeps {
  readonly sources: () => readonly CalendarWriterSource[]
  readonly logger: IScopedLogger
  readonly timeoutMs: number
}

class SourceTimeout extends Error {}

function refuse(reason: CalendarWriteRefusalReason, detail?: string): CalendarWriteResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail }
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new SourceTimeout(`no answer in ${ms}ms`)), ms)
  })
  try {
    return await Promise.race([p, timeout])
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

function stamp(sourceId: string, local: string): string {
  return `${sourceId}:${local}`
}

function unstamp(sourceId: string, stamped: string): string | null {
  const prefix = `${sourceId}:`
  return stamped.startsWith(prefix) && stamped.length > prefix.length
    ? stamped.slice(prefix.length)
    : null
}

interface Owner {
  readonly source: CalendarWriterSource
  readonly localCalendarId: string
}

type WriteOp = CalendarWriteOp

export function createCalendarsWriter(deps: CalendarsWriterDeps): ICalendarsEditProvider {
  /** One `info` line per typed refusal, so a refused write is never silent. */
  function refused(
    op: WriteOp,
    calendarId: string,
    reason: CalendarWriteRefusalReason,
    detail: string,
  ): CalendarWriteResult {
    deps.logger.info('calendar write refused', { meta: { op, calendarId, reason, detail } })
    return refuse(reason, detail)
  }

  /**
   * The sources whose stamp prefixes `calendarId`, longest id first: source `a` and source `a:b`
   * both prefix `a:b:cal`, and the longer stamp is the more specific owner.
   */
  function candidates(calendarId: string): readonly CalendarWriterSource[] {
    return deps
      .sources()
      .filter((s) => unstamp(s.id, calendarId) !== null)
      .sort((x, y) => y.id.length - x.id.length)
  }

  /** The calendar's owning source and what it declared it can do, or the refusal. */
  async function resolve(op: WriteOp, calendarId: string): Promise<Owner | CalendarWriteResult> {
    for (const source of candidates(calendarId)) {
      const localCalendarId = unstamp(source.id, calendarId)
      if (localCalendarId === null) continue
      try {
        const listed = await withTimeout(source.provider.listCalendars(), deps.timeoutMs)
        const info = listed.find((c) => c.id === localCalendarId)
        if (info === undefined) continue
        if (info.readBlocked !== undefined) {
          // Listed but unreadable (planning#1474): say so, a calendar that answers nothing is not "read-only".
          return refused(
            op,
            calendarId,
            info.readBlocked.reason === 'unreachable' ? 'source-unavailable' : 'read-only',
            info.readBlocked.detail ?? `calendar '${calendarId}' cannot be reached right now`,
          )
        }
        if (info.writes.length === 0) {
          return refused(op, calendarId, 'read-only', `calendar '${calendarId}' is read-only`)
        }
        if (!info.writes.includes(op)) {
          return refused(
            op,
            calendarId,
            'unsupported',
            `calendar '${calendarId}' does not support '${op}'`,
          )
        }
        return { source, localCalendarId }
      } catch (err: unknown) {
        return failure(op, source.id, calendarId, err)
      }
    }
    return refused(op, calendarId, 'not-found', `no calendar '${calendarId}'`)
  }

  function failure(
    op: WriteOp,
    sourceId: string,
    calendarId: string,
    err: unknown,
  ): CalendarWriteResult {
    const timedOut = err instanceof SourceTimeout
    deps.logger.warn('calendar write refused: the source did not complete it', {
      meta: { op, sourceId, calendarId, error: messageOf(err) },
    })
    return refuse(timedOut ? 'source-unavailable' : 'source-failed', messageOf(err))
  }

  function restamp(sourceId: string, result: CalendarWriteResult): CalendarWriteResult {
    if (!result.ok || result.event === undefined) return result
    const event: CalendarEvent = {
      ...result.event,
      id: stamp(sourceId, result.event.id),
      calendarId: stamp(sourceId, result.event.calendarId),
    }
    return { ok: true, event }
  }

  async function run(
    op: WriteOp,
    calendarId: string,
    call: (owner: Owner) => Promise<CalendarWriteResult> | null,
  ): Promise<CalendarWriteResult> {
    const owner = await resolve(op, calendarId)
    if (!('localCalendarId' in owner)) return owner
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
          meta: { op, calendarId, reason: result.reason },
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
        if (eventId === null) return Promise.resolve(notYours(input.eventId, source.id))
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
        if (eventId === null) return Promise.resolve(notYours(input.eventId, source.id))
        if (source.provider.deleteEvent === undefined) return null
        return source.provider.deleteEvent({ calendarId: localCalendarId, eventId })
      }),
  }
}

/** An event id that does not carry this source's stamp is not one of its events. */
function notYours(eventId: string, sourceId: string): CalendarWriteResult {
  return refuse('not-found', `event '${eventId}' is not an event of source '${sourceId}'`)
}
