/**
 * The CHECKED read of the calendar sources: the events that were read, and every requested calendar
 * that was not read completely. It exists so nothing downstream treats "the source did not answer"
 * as "the calendar is empty" (planning#1452): a reminder is cancelled only on a complete read.
 *
 * A calendar is unread when its read threw or timed out, when its source has no checked read of
 * its own (its plain answer cannot tell a failure from an empty calendar), when the source named
 * it, or when no registered source owns its id.
 */
import type {
  CalendarEvent,
  CalendarInfo,
  CalendarListEventsCheckedResult,
  CalendarUnread,
  ICalendarSourceProvider,
  IScopedLogger,
} from '@dominevo/types'
import { settleSourcesWithTimeout } from '../shared/settle-sources.js'
import { detailForLog, messageOf, withTimeout } from './calendars-write-access.js'

/** How many calendars of ONE source are read at the same time. */
export const CALENDAR_READ_CONCURRENCY = 4

/** How long a source's list of calendars is good for on the write path. */
export const CALENDAR_LISTING_FRESH_MS: number = 5 * 60_000

export interface CalendarSourceEntry {
  readonly id: string
  readonly provider: ICalendarSourceProvider
}

export interface CalendarsCheckedReadDeps {
  readonly sources: () => readonly CalendarSourceEntry[]
  /** For ONE calendar's events, and for one source's list of calendars. */
  readonly timeoutMs: number
  readonly logger: IScopedLogger
  /** Where an answered list of calendars is kept for the write path. */
  readonly listing?: CalendarListingMemo
}

/** A checked read always names its calendars: "everything" cannot be checked for completeness. */
export interface CalendarsCheckedReadInput {
  readonly startMs: number
  readonly endMs: number
  readonly calendarIds: readonly string[]
  /**
   * A calendar whose turn has not come after this long is not asked: it is unread. Absent: all are
   * asked, however long that takes.
   */
  readonly startWithinMs?: number
}

/** One calendar as the sources list it right now, under its aggregated id. */
export interface ListedCalendar {
  readonly id: string
  readonly name: string
  readonly sourceId: string
  readonly storesReminders: boolean
}

export interface CalendarsCheckedListing {
  readonly calendars: readonly ListedCalendar[]
  /** The sources that did NOT answer: nothing can be said about their calendars. */
  readonly unanswered: readonly string[]
}

/**
 * The last list of calendars each source answered, so a write does not make the source list its
 * calendars again when it just did. Only what a source ANSWERED is kept: nothing here stands in
 * for a source that did not answer.
 */
export class CalendarListingMemo {
  private readonly bySource = new Map<
    string,
    { readonly atMs: number; readonly calendars: readonly ListedCalendar[] }
  >()

  constructor(private readonly now: () => number) {}

  remember(sourceId: string, calendars: readonly ListedCalendar[]): void {
    this.bySource.set(sourceId, { atMs: this.now(), calendars })
  }

  /** The source's calendars if it listed them less than `maxAgeMs` ago, else `null`. */
  recent(sourceId: string, maxAgeMs: number): readonly ListedCalendar[] | null {
    const kept = this.bySource.get(sourceId)
    if (kept === undefined) return null
    const age = this.now() - kept.atMs
    return age >= 0 && age < maxAgeMs ? kept.calendars : null
  }
}

export function stampCalendarId(sourceId: string, localId: string): string {
  return `${sourceId}:${localId}`
}

/**
 * One source's answer as listed calendars, kept for the write path ONLY when the source really
 * answered: a list in which a calendar is marked `readBlocked` is what the source falls back to
 * while it cannot be reached, and remembering it would let a write trust it for minutes.
 */
export function listedCalendarsOf(
  sourceId: string,
  answered: readonly CalendarInfo[],
  memo: CalendarListingMemo | undefined,
): readonly ListedCalendar[] {
  const calendars = answered.map(
    (cal): ListedCalendar => ({
      id: stampCalendarId(sourceId, cal.id),
      name: cal.name,
      sourceId,
      storesReminders: cal.storesReminders === true,
    }),
  )
  if (answered.every((cal) => cal.readBlocked === undefined)) memo?.remember(sourceId, calendars)
  return calendars
}

export function localCalendarIdOf(stamped: string, sourceId: string): string | null {
  const prefix = `${sourceId}:`
  if (!stamped.startsWith(prefix)) return null
  return stamped.slice(prefix.length)
}

/** The registered source an aggregated id belongs to: the longest source id that prefixes it. */
export function owningSourceOf(
  stamped: string,
  sources: readonly CalendarSourceEntry[],
): CalendarSourceEntry | null {
  let best: CalendarSourceEntry | null = null
  for (const source of sources) {
    if (localCalendarIdOf(stamped, source.id) === null) continue
    if (best === null || source.id.length > best.id.length) best = source
  }
  return best
}

function stampEvent(sourceId: string, ev: CalendarEvent): CalendarEvent {
  return {
    ...ev,
    calendarId: stampCalendarId(sourceId, ev.calendarId),
    id: stampCalendarId(sourceId, ev.id),
    ...(ev.seriesId !== undefined ? { seriesId: stampCalendarId(sourceId, ev.seriesId) } : {}),
  }
}

async function readOneCalendar(
  source: CalendarSourceEntry,
  localId: string,
  window: { readonly startMs: number; readonly endMs: number },
): Promise<CalendarListEventsCheckedResult> {
  const input = { startMs: window.startMs, endMs: window.endMs, calendarIds: [localId] }
  const checked = source.provider.listEventsChecked
  if (checked === undefined) {
    // The plain read answers [] for a failure as well as for an empty calendar.
    const events = await source.provider.listEvents(input)
    return { events, unread: [{ calendarId: localId, reason: 'unreachable' }] }
  }
  return checked.call(source.provider, input)
}

/** `work` over `items`, at most `limit` at a time, results in the order of `items`. */
async function mapBounded<T, R>(
  items: readonly T[],
  limit: number,
  work: (item: T) => Promise<R>,
): Promise<readonly R[]> {
  const results = new Map<number, R>()
  let next = 0
  const lane = async (): Promise<void> => {
    while (next < items.length) {
      const index = next
      next += 1
      const item = items[index]
      if (item === undefined) continue
      results.set(index, await work(item))
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => lane()))
  return items.flatMap((_, index) => {
    const result = results.get(index)
    return result === undefined ? [] : [result]
  })
}

type CalendarRead =
  | {
      readonly ok: true
      readonly localId: string
      readonly answer: CalendarListEventsCheckedResult
    }
  | { readonly ok: false; readonly localId: string; readonly error: string }

/**
 * Every calendar is read on its own, {@link CALENDAR_READ_CONCURRENCY} of a source at a time, and
 * each has `timeoutMs` from the moment ITS read starts: a slow calendar is unread alone, and a
 * source with many calendars is not cut off as a whole.
 */
export async function readCalendarsChecked(
  deps: CalendarsCheckedReadDeps,
  input: CalendarsCheckedReadInput,
): Promise<CalendarListEventsCheckedResult> {
  const sources = deps.sources()
  const bySource = new Map<
    string,
    { readonly source: CalendarSourceEntry; readonly ids: string[] }
  >()
  const unread: CalendarUnread[] = []
  for (const calendarId of new Set(input.calendarIds)) {
    const source = owningSourceOf(calendarId, sources)
    const localId = source === null ? null : localCalendarIdOf(calendarId, source.id)
    if (source === null || localId === null) {
      unread.push({ calendarId, reason: 'unreachable' })
      continue
    }
    const group = bySource.get(source.id) ?? { source, ids: [] }
    group.ids.push(localId)
    bySource.set(source.id, group)
  }
  const events: CalendarEvent[] = []
  const startedMs = performance.now()
  const { startWithinMs = Number.POSITIVE_INFINITY } = input
  await Promise.all(
    [...bySource.values()].map(async ({ source, ids }) => {
      const reads = await mapBounded(
        ids,
        CALENDAR_READ_CONCURRENCY,
        async (localId): Promise<CalendarRead> => {
          if (performance.now() - startedMs >= startWithinMs) {
            return { ok: false, localId, error: 'not asked: the calendars before it took too long' }
          }
          try {
            const answer = await withTimeout(
              Promise.resolve().then(() => readOneCalendar(source, localId, input)),
              deps.timeoutMs,
            )
            return { ok: true, localId, answer }
          } catch (err: unknown) {
            return { ok: false, localId, error: messageOf(err) }
          }
        },
      )
      const failed = reads.flatMap((read) => (read.ok ? [] : [read]))
      const [first] = failed
      const firstFailed =
        first === undefined
          ? undefined
          : detailForLog(first.error, stampCalendarId(source.id, first.localId), source.id)
      if (failed.length > 0) {
        deps.logger.warn('calendar-source checked read failed; those calendars count as unread', {
          meta: {
            sourceId: source.id,
            calendars: failed.length,
            of: ids.length,
            error: firstFailed,
          },
        })
      }
      for (const read of reads) {
        if (!read.ok) {
          unread.push({
            calendarId: stampCalendarId(source.id, read.localId),
            reason: 'unreachable',
          })
          continue
        }
        for (const ev of read.answer.events) events.push(stampEvent(source.id, ev))
        for (const u of read.answer.unread) {
          unread.push({ calendarId: stampCalendarId(source.id, u.calendarId), reason: u.reason })
        }
      }
    }),
  )
  return { events: events.toSorted((a, b) => a.startMs - b.startMs), unread }
}

/**
 * The calendars the sources list right now. `sourceIds` asks only those sources (a caller that
 * needs one source's answer does not make every account list its calendars).
 */
export async function listCalendarsChecked(
  deps: CalendarsCheckedReadDeps,
  only?: { readonly sourceIds: readonly string[] },
): Promise<CalendarsCheckedListing> {
  const asked = deps
    .sources()
    .filter((source) => only === undefined || only.sourceIds.includes(source.id))
  const settled = await settleSourcesWithTimeout<ListedCalendar>(
    asked.map(
      (source) =>
        [
          source.id,
          async (): Promise<readonly ListedCalendar[]> =>
            listedCalendarsOf(source.id, await source.provider.listCalendars(), deps.listing),
        ] as const,
    ),
    deps.timeoutMs,
  )
  const calendars: ListedCalendar[] = []
  const unanswered: string[] = []
  for (const [sourceId, result] of settled) {
    if (result.ok) calendars.push(...result.value)
    else unanswered.push(sourceId)
  }
  return { calendars, unanswered }
}
