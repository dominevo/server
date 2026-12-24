/**
 * The CHECKED read of the calendar sources: the events that were read, and every requested calendar
 * that was not read completely. It exists so nothing downstream treats "the source did not answer"
 * as "the calendar is empty" (planning#1452): a reminder is cancelled only on a complete read.
 *
 * A calendar is unread when its source threw or timed out, when its source has no checked read of
 * its own (its plain answer cannot tell a failure from an empty calendar), when the source named
 * it, or when no registered source owns its id.
 */
import type {
  CalendarEvent,
  CalendarListEventsCheckedResult,
  CalendarUnread,
  ICalendarSourceProvider,
  IScopedLogger,
} from '@dominevo/types'
import { settleSourcesWithTimeout } from '../shared/settle-sources.js'

export interface CalendarSourceEntry {
  readonly id: string
  readonly provider: ICalendarSourceProvider
}

export interface CalendarsCheckedReadDeps {
  readonly sources: () => readonly CalendarSourceEntry[]
  readonly timeoutMs: number
  readonly logger: IScopedLogger
}

/** A checked read always names its calendars: "everything" cannot be checked for completeness. */
export interface CalendarsCheckedReadInput {
  readonly startMs: number
  readonly endMs: number
  readonly calendarIds: readonly string[]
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

export function stampCalendarId(sourceId: string, localId: string): string {
  return `${sourceId}:${localId}`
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

async function readOneSource(
  source: CalendarSourceEntry,
  localIds: readonly string[],
  window: { readonly startMs: number; readonly endMs: number },
): Promise<CalendarListEventsCheckedResult> {
  const input = { startMs: window.startMs, endMs: window.endMs, calendarIds: [...localIds] }
  const checked = source.provider.listEventsChecked
  if (checked === undefined) {
    // The plain read answers [] for a failure as well as for an empty calendar.
    const events = await source.provider.listEvents(input)
    return {
      events,
      unread: localIds.map((calendarId): CalendarUnread => ({ calendarId, reason: 'unreachable' })),
    }
  }
  return checked.call(source.provider, input)
}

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
  const settled = await settleSourcesWithTimeout<CalendarListEventsCheckedResult>(
    [...bySource.values()].map(
      (group) =>
        [
          group.source.id,
          async (): Promise<readonly CalendarListEventsCheckedResult[]> => [
            await readOneSource(group.source, group.ids, input),
          ],
        ] as const,
    ),
    deps.timeoutMs,
  )
  const events: CalendarEvent[] = []
  for (const [sourceId, result] of settled) {
    const group = bySource.get(sourceId)
    if (group === undefined) continue
    if (!result.ok) {
      deps.logger.warn('calendar-source checked read failed; its calendars count as unread', {
        meta: { sourceId, calendars: group.ids.length, error: result.error.message },
      })
      for (const localId of group.ids) {
        unread.push({ calendarId: stampCalendarId(sourceId, localId), reason: 'unreachable' })
      }
      continue
    }
    for (const answer of result.value) {
      for (const ev of answer.events) events.push(stampEvent(sourceId, ev))
      for (const u of answer.unread) {
        unread.push({ calendarId: stampCalendarId(sourceId, u.calendarId), reason: u.reason })
      }
    }
  }
  return { events: events.toSorted((a, b) => a.startMs - b.startMs), unread }
}

export async function listCalendarsChecked(
  deps: CalendarsCheckedReadDeps,
): Promise<CalendarsCheckedListing> {
  const settled = await settleSourcesWithTimeout<ListedCalendar>(
    deps.sources().map(
      (source) =>
        [
          source.id,
          async (): Promise<readonly ListedCalendar[]> =>
            (await source.provider.listCalendars()).map(
              (cal): ListedCalendar => ({
                id: stampCalendarId(source.id, cal.id),
                name: cal.name,
                sourceId: source.id,
                storesReminders: cal.storesReminders === true,
              }),
            ),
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
