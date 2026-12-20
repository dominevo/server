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

export function createCalendarsWriter(deps: CalendarsWriterDeps): ICalendarsEditProvider {
  /** The calendar's owning source, or the refusal. Reads the source's own `writable` declaration. */
  async function resolve(calendarId: string): Promise<Owner | CalendarWriteResult> {
    for (const source of deps.sources()) {
      const localCalendarId = unstamp(source.id, calendarId)
      if (localCalendarId === null) continue
      try {
        const listed = await withTimeout(source.provider.listCalendars(), deps.timeoutMs)
        const info = listed.find((c) => c.id === localCalendarId)
        if (info === undefined) return refuse('not-found', `no calendar '${calendarId}'`)
        if (!info.writable) return refuse('read-only', `calendar '${calendarId}' is read-only`)
        return { source, localCalendarId }
      } catch (err: unknown) {
        return failure(source.id, calendarId, err)
      }
    }
    return refuse('not-found', `no calendar source owns '${calendarId}'`)
  }

  function failure(sourceId: string, calendarId: string, err: unknown): CalendarWriteResult {
    const timedOut = err instanceof SourceTimeout
    deps.logger.warn('calendar write refused: the source did not complete it', {
      meta: { sourceId, calendarId, error: messageOf(err) },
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
    calendarId: string,
    op: (owner: Owner) => Promise<CalendarWriteResult> | null,
  ): Promise<CalendarWriteResult> {
    const owner = await resolve(calendarId)
    if (!('localCalendarId' in owner)) return owner
    const pending = op(owner)
    if (pending === null) {
      return refuse('unsupported', `source '${owner.source.id}' cannot do this on its calendars`)
    }
    try {
      return restamp(owner.source.id, await withTimeout(pending, deps.timeoutMs))
    } catch (err: unknown) {
      return failure(owner.source.id, calendarId, err)
    }
  }

  function badRange(draft: { readonly startMs: number; readonly endMs: number }): boolean {
    return !(draft.endMs > draft.startMs)
  }

  return {
    createEvent: async (input: CalendarCreateEventInput) => {
      if (badRange(input.event)) return refuse('invalid', 'the event must end after it starts')
      return run(input.calendarId, ({ source, localCalendarId }) =>
        source.provider.createEvent === undefined
          ? null
          : source.provider.createEvent({
              calendarId: localCalendarId,
              event: input.event,
            }),
      )
    },
    updateEvent: async (input: CalendarUpdateEventInput) => {
      if (badRange(input.event)) return refuse('invalid', 'the event must end after it starts')
      return run(input.calendarId, ({ source, localCalendarId }) => {
        const eventId = unstamp(source.id, input.eventId)
        if (source.provider.updateEvent === undefined) return null
        return source.provider.updateEvent({
          calendarId: localCalendarId,
          eventId: eventId ?? input.eventId,
          event: input.event,
        })
      })
    },
    deleteEvent: async (input: CalendarDeleteEventInput) =>
      run(input.calendarId, ({ source, localCalendarId }) => {
        const eventId = unstamp(source.id, input.eventId)
        if (source.provider.deleteEvent === undefined) return null
        return source.provider.deleteEvent({
          calendarId: localCalendarId,
          eventId: eventId ?? input.eventId,
        })
      }),
  }
}
