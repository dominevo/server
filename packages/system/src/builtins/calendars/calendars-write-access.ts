/**
 * What the write path of the `calendars` aggregator shares between a plain write
 * (`calendars-write.ts`) and a move (`calendars-move.ts`, planning#1501): finding the owning
 * source of a stamped calendar, the per-call timeout, the stamp and unstamp of ids, and the one
 * log line per refusal. Every expected refusal is an ANSWER, never a thrown error.
 */
import { createHash } from 'node:crypto'
import type {
  CalendarEvent,
  CalendarWriteOp,
  CalendarWriteRefusalReason,
  CalendarWriteResult,
  ICalendarSourceProvider,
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

export class SourceTimeout extends Error {}

export function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}

export async function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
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

export function stamp(sourceId: string, local: string): string {
  return `${sourceId}:${local}`
}

export function unstamp(sourceId: string, stamped: string): string | null {
  const prefix = `${sourceId}:`
  return stamped.startsWith(prefix) && stamped.length > prefix.length
    ? stamped.slice(prefix.length)
    : null
}

/** An event with the aggregator's stamp on every id it carries. */
export function stampEvent(sourceId: string, event: CalendarEvent): CalendarEvent {
  const { seriesId, ...rest } = event
  return {
    ...rest,
    id: stamp(sourceId, event.id),
    calendarId: stamp(sourceId, event.calendarId),
    ...(seriesId !== undefined ? { seriesId: stamp(sourceId, seriesId) } : {}),
  }
}

/** An event id that does not carry this source's stamp is not one of its events. */
export function notYours(eventId: string, sourceId: string): string {
  return `event '${eventId}' is not an event of source '${sourceId}'`
}

export interface Owner {
  readonly source: CalendarWriterSource
  readonly localCalendarId: string
}

export function isOwner(found: Owner | CalendarWriteResult): found is Owner {
  return 'localCalendarId' in found
}

export function refuse(reason: CalendarWriteRefusalReason, detail?: string): CalendarWriteResult {
  return detail === undefined ? { ok: false, reason } : { ok: false, reason, detail }
}

export interface WriteAccess {
  /** One `info` line per typed refusal, so a refused write is never silent. */
  readonly refused: (
    label: string,
    calendarId: string,
    reason: CalendarWriteRefusalReason,
    detail: string,
  ) => CalendarWriteResult
  /** The calendar's owning source and what it declared it can do for `op`, or the refusal. */
  readonly resolve: (
    op: CalendarWriteOp,
    calendarId: string,
    label?: string,
  ) => Promise<Owner | CalendarWriteResult>
  /** The source and the opaque reference a log line carries in place of the calendar's id. */
  readonly where: (calendarId: string) => CalendarLogWhere
  /** A source call that threw or timed out, as the refusal it is. */
  readonly failure: (
    label: string,
    sourceId: string,
    calendarId: string,
    err: unknown,
  ) => CalendarWriteResult
}

/**
 * What a log line says about a calendar: a short hash, the same for the same calendar, that does
 * not name it (D1234: a log never names a calendar).
 */
export function calendarLogRef(calendarId: string): string {
  return createHash('sha256').update(calendarId).digest('hex').slice(0, 12)
}

/** The same for one event of a calendar. */
export function eventLogRef(calendarId: string, eventId: string): string {
  return createHash('sha256').update(`${calendarId}\u0000${eventId}`).digest('hex').slice(0, 12)
}

/**
 * A sentence written for the caller or by a source, with the calendar's id taken out before it is
 * logged: the id the hub uses, and the source's own id inside it (which can be an e-mail address).
 */
export function detailForLog(detail: string, calendarId: string, sourceId: string | null): string {
  const ref = calendarLogRef(calendarId)
  const whole = detail.split(calendarId).join(ref)
  const localId = sourceId === null ? null : unstamp(sourceId, calendarId)
  return localId === null || localId === '' ? whole : whole.split(localId).join(ref)
}

/** Where a write went, as a log line may say it. */
export interface CalendarLogWhere {
  readonly sourceId: string | null
  readonly calendar: string
}

export function createWriteAccess(deps: CalendarsWriterDeps): WriteAccess {
  function where(calendarId: string): CalendarLogWhere {
    return {
      sourceId: candidates(calendarId)[0]?.id ?? null,
      calendar: calendarLogRef(calendarId),
    }
  }

  function refused(
    label: string,
    calendarId: string,
    reason: CalendarWriteRefusalReason,
    detail: string,
  ): CalendarWriteResult {
    deps.logger.info('calendar write refused', {
      meta: {
        op: label,
        ...where(calendarId),
        reason,
        detail: detailForLog(detail, calendarId, where(calendarId).sourceId),
      },
    })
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

  function failure(
    label: string,
    sourceId: string,
    calendarId: string,
    err: unknown,
  ): CalendarWriteResult {
    const timedOut = err instanceof SourceTimeout
    deps.logger.warn('calendar write refused: the source did not complete it', {
      meta: {
        op: label,
        sourceId,
        calendar: calendarLogRef(calendarId),
        error: detailForLog(messageOf(err), calendarId, sourceId),
      },
    })
    return refuse(timedOut ? 'source-unavailable' : 'source-failed', messageOf(err))
  }

  async function resolve(
    op: CalendarWriteOp,
    calendarId: string,
    label: string = op,
  ): Promise<Owner | CalendarWriteResult> {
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
            label,
            calendarId,
            info.readBlocked.reason === 'unreachable' ? 'source-unavailable' : 'read-only',
            info.readBlocked.detail ?? `calendar '${calendarId}' cannot be reached right now`,
          )
        }
        if (info.writes.length === 0) {
          return refused(label, calendarId, 'read-only', `calendar '${calendarId}' is read-only`)
        }
        if (!info.writes.includes(op)) {
          return refused(
            label,
            calendarId,
            'unsupported',
            `calendar '${calendarId}' does not support '${op}'`,
          )
        }
        return { source, localCalendarId }
      } catch (err: unknown) {
        return failure(label, source.id, calendarId, err)
      }
    }
    return refused(label, calendarId, 'not-found', `no calendar '${calendarId}'`)
  }

  return { refused, resolve, failure, where }
}
