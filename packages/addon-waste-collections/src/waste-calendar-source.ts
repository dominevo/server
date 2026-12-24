/**
 * Map configured waste sources + cached Collection entries onto calendar-source.
 */
import type {
  CalendarEvent,
  CalendarInfo,
  CalendarListEventsCheckedResult,
  CalendarListEventsInput,
  CalendarUnread,
  ICalendarSourceProvider,
  IScopedLogger,
} from '@dominevo/types'
import type { WasteCollectionEntry, WasteSourceConfig } from './waste-types.js'

export interface WasteCalendarSourceDeps {
  readonly logger: IScopedLogger
  readonly listConfigured: () => readonly WasteSourceConfig[]
  /** Cached entries keyed by source config id. */
  readonly getEntries: (sourceId: string) => readonly WasteCollectionEntry[]
  /**
   * Whether the entries of a source were ever fetched. Absent = unknown: a checked read then
   * calls every calendar unread, so an empty cache never reads as "no collections".
   */
  readonly hasEntries?: (sourceId: string) => boolean
}

function startOfUtcDayMs(isoDate: string): number {
  const [y, m, d] = isoDate.split('-').map((p) => Number(p))
  return Date.UTC(y!, m! - 1, d!)
}

function endOfUtcDayMs(isoDate: string): number {
  return startOfUtcDayMs(isoDate) + 24 * 60 * 60 * 1000
}

export function collectionsToEvents(
  sourceId: string,
  entries: readonly WasteCollectionEntry[],
  range: { readonly startMs: number; readonly endMs: number },
): readonly CalendarEvent[] {
  const out: CalendarEvent[] = []
  for (const e of entries) {
    const startMs = startOfUtcDayMs(e.date)
    const endMs = endOfUtcDayMs(e.date)
    if (endMs <= range.startMs || startMs >= range.endMs) continue
    out.push({
      id: `${sourceId}:${e.date}:${e.type}`,
      calendarId: sourceId,
      title: e.type,
      startMs,
      endMs,
      allDay: true,
      ...(e.description !== undefined ? { description: e.description } : {}),
      ...(e.location !== undefined ? { location: e.location } : {}),
    })
  }
  return out
}

export function createWasteCalendarSource(deps: WasteCalendarSourceDeps): ICalendarSourceProvider {
  /**
   * The cached collections of the requested sources, and every requested calendar that was NOT
   * read: it is not a configured, enabled source, or its entries were never fetched.
   */
  function readEvents(input: CalendarListEventsInput): CalendarListEventsCheckedResult {
    const wanted = input.calendarIds !== undefined ? new Set(input.calendarIds) : null
    const configured = deps.listConfigured().filter((s) => s.enabled)
    const events: CalendarEvent[] = []
    const read = new Set<string>()
    const unread: CalendarUnread[] = []
    for (const s of configured) {
      if (wanted !== null && !wanted.has(s.id)) continue
      events.push(
        ...collectionsToEvents(s.id, deps.getEntries(s.id), {
          startMs: input.startMs,
          endMs: input.endMs,
        }),
      )
      if (deps.hasEntries?.(s.id) === true) read.add(s.id)
      else unread.push({ calendarId: s.id, reason: 'unreachable' })
    }
    for (const id of wanted ?? []) {
      if (!read.has(id) && !unread.some((u) => u.calendarId === id)) {
        unread.push({ calendarId: id, reason: 'unreachable' })
      }
    }
    return { events, unread }
  }

  return {
    listCalendars: async (): Promise<readonly CalendarInfo[]> => {
      return deps
        .listConfigured()
        .filter((s) => s.enabled)
        .map(
          (s): CalendarInfo => ({
            id: s.id,
            instanceId: s.id,
            name: s.label,
            source: 'addon',
            enabled: true,
            // A collection schedule is read from its provider; the hub never edits it.
            writes: [],
          }),
        )
    },
    listEvents: async (input: CalendarListEventsInput): Promise<readonly CalendarEvent[]> =>
      readEvents(input).events,
    listEventsChecked: async (
      input: CalendarListEventsInput,
    ): Promise<CalendarListEventsCheckedResult> => readEvents(input),
  }
}
